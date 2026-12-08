import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { createFamilyMediaPreviewUrlMaps } from '../lib/privateMedia'
import { classifyLifeStatus, isPresumedLivingCandidate, type StatsEvent, type StatsPerson } from '../lib/familyStatistics'
import './living-status-review.css'

type ReviewPerson = StatsPerson & { death_date_end?: string | null; birth_date_text?: string | null; birth_date_precision?: string; death_date_precision?: string; moderation_status: string; media_id?: string; portrait?: string }
type LinkedDeathEvent = StatsEvent & { moderation_status?: string; sensitivity?: string }
type StatusFilter = 'all' | 'confirmed-living' | 'presumed-living' | 'deceased' | 'unknown'

const displayDate = (person: ReviewPerson, key: 'birth' | 'death') => {
  const value = key === 'birth' ? person.birth_date : person.death_date
  const text = key === 'birth' ? person.birth_date_text : person.death_date_text
  const precision = key === 'birth' ? person.birth_date_precision : person.death_date_precision
  if (value) {
    const d = new Date(`${value.slice(0, 10)}T00:00:00Z`)
    const formatted = Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d)
    return precision === 'approximate' ? `c. ${formatted}` : precision === 'year' ? value.slice(0, 4) : precision === 'month' ? new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d) : formatted
  }
  return text?.trim() || 'Not recorded'
}

function ageAtNow(person: ReviewPerson) {
  if (!person.birth_date || person.birth_date_end || !['exact', 'month', 'year', 'approximate'].includes(person.birth_date_precision ?? 'exact')) return null
  const birth = new Date(`${person.birth_date.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(birth.getTime())) return null
  const now = new Date()
  let years = now.getUTCFullYear() - birth.getUTCFullYear()
  if (now.getUTCMonth() < birth.getUTCMonth() || now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate()) years--
  return years >= 0 ? years : null
}

function suggestion(person: ReviewPerson, events: LinkedDeathEvent[]) {
  return isPresumedLivingCandidate(person, events)
}

export function LivingStatusReview() {
  const { client, membership } = useAuth()
  const { actualRole, effectiveRole } = useViewAs()
  const [people, setPeople] = useState<ReviewPerson[]>([])
  const [events, setEvents] = useState<LinkedDeathEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState('')
  const [surname, setSurname] = useState('all')
  const [ageBand, setAgeBand] = useState('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [sort, setSort] = useState<'name' | 'birth' | 'age'>('name')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const familyId = membership?.family_id
  const isAdmin = actualRole === 'administrator' && effectiveRole === 'administrator'

  const load = useCallback(async () => {
    if (!client || !familyId || !isAdmin) { setError('Administrator access is required to review living status.'); setLoading(false); return }
    setLoading(true); setError('')
    const [personResult, eventResult, mediaResult] = await Promise.all([
      client.from('family_members').select('id,given_names,surname,maiden_or_previous_names,birth_date,birth_date_end,birth_date_text,birth_date_precision,death_date,death_date_end,death_date_text,death_date_precision,living_status,birth_location_id,moderation_status').eq('family_id', familyId).order('surname').order('given_names'),
      client.from('family_events').select('id,event_type,event_date,event_date_end,event_date_text,event_date_precision,family_event_people(family_member_id)').eq('family_id', familyId).in('event_type', ['death','DEAT']),
      client.from('family_member_profile_media').select('family_member_id,media_id').eq('family_id', familyId),
    ])
    if (personResult.error || eventResult.error || mediaResult.error) { setError(`Living status records could not be loaded: ${(personResult.error ?? eventResult.error ?? mediaResult.error)?.message ?? 'database request failed'}`); setPeople([]); setEvents([]); setLoading(false); return }
    const mediaLinks = mediaResult.data ?? []
    const photoByPerson = new Map(mediaLinks.map(link => [link.family_member_id, link.media_id]))
    const photoIds = [...new Set(mediaLinks.map(link => link.media_id))]
    let signed: Record<string, string> = {}
    try { if (photoIds.length) { const urls = await createFamilyMediaPreviewUrlMaps(client, familyId, photoIds); signed = { ...urls.originalUrls, ...urls.thumbnailUrls } } }
    catch { /* The review remains available if a preview is temporarily unavailable. */ }
    const photoMap = new Map(mediaLinks.map(link => [link.family_member_id, signed[link.media_id] ?? '']))
    setPeople(((personResult.data ?? []) as ReviewPerson[]).map(person => ({ ...person, media_id: photoByPerson.get(person.id), portrait: photoMap.get(person.id) })))
    setEvents((eventResult.data ?? []) as unknown as LinkedDeathEvent[])
    setLoading(false)
  }, [client, familyId, isAdmin])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!client || !familyId || !isAdmin) return
    const channel = client.channel(`living-status-review-${familyId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'family_members', filter: `family_id=eq.${familyId}` }, () => void load()).on('postgres_changes', { event: '*', schema: 'public', table: 'family_events', filter: `family_id=eq.${familyId}` }, () => void load()).subscribe()
    return () => { void client.removeChannel(channel) }
  }, [client, familyId, isAdmin, load])

  const surnameOptions = useMemo(() => [...new Set(people.map(person => person.surname.trim()).filter(Boolean))].sort((a,b) => a.localeCompare(b)), [people])
  const enriched = useMemo(() => people.map(person => {
    const personEvents = events.filter(event => event.family_event_people?.some(link => link.family_member_id === person.id))
    const effective = classifyLifeStatus(person, personEvents)
    const presumed = suggestion(person, personEvents)
    return { person, personEvents, effective, presumed, age: ageAtNow(person) }
  }), [people, events])
  const totals = useMemo(() => ({
    living: enriched.filter(row => row.person.living_status === 'living' && row.effective === 'living').length,
    presumed: enriched.filter(row => row.presumed).length,
    deceased: enriched.filter(row => row.effective === 'deceased').length,
    unknown: enriched.filter(row => row.effective === 'unknown' && !row.presumed).length,
  }), [enriched])
  const visible = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    return enriched.filter(({ person, effective, presumed, age }) => {
      const nameMatches = !term || `${person.given_names} ${person.surname} ${(person.maiden_or_previous_names ?? []).join(' ')}`.toLocaleLowerCase().includes(term)
      const surnameMatches = surname === 'all' || person.surname === surname
      const ageMatches = ageBand === 'all' || age !== null && (ageBand === '0-17' ? age < 18 : ageBand === '18-39' ? age >= 18 && age < 40 : ageBand === '40-64' ? age >= 40 && age < 65 : age >= 65)
    const statusMatches = statusFilter === 'all' ? effective === 'unknown' || presumed : statusFilter === 'confirmed-living' ? person.living_status === 'living' && effective === 'living' : statusFilter === 'presumed-living' ? presumed : statusFilter === 'deceased' ? effective === 'deceased' : effective === 'unknown' && !presumed
      return nameMatches && surnameMatches && ageMatches && statusMatches
    }).sort((a,b) => sort === 'name' ? `${a.person.surname} ${a.person.given_names}`.localeCompare(`${b.person.surname} ${b.person.given_names}`) : sort === 'birth' ? (a.person.birth_date ?? '9999').localeCompare(b.person.birth_date ?? '9999') : (b.age ?? -1) - (a.age ?? -1))
  }, [enriched, query, surname, ageBand, statusFilter, sort])

  async function updateStatuses(ids: string[], status: 'living' | 'deceased' | 'unknown', confirmBulk: boolean) {
    if (!client || !familyId || !isAdmin || !ids.length) return
    if (confirmBulk && !window.confirm(`Set ${ids.length} selected ${ids.length === 1 ? 'profile' : 'profiles'} to “${status}”? This confirms a status change in the family archive.`)) return
    setError(''); setMessage('')
    const { error: updateError } = await client.from('family_members').update({ living_status: status }).eq('family_id', familyId).in('id', ids)
    if (updateError) { setError(`Status update failed: ${updateError.message}`); return }
    setSelected(current => { const next = new Set(current); ids.forEach(id => next.delete(id)); return next })
    setMessage(`${ids.length} ${ids.length === 1 ? 'profile' : 'profiles'} updated to ${status}.`)
    await load()
  }

  const requiringReview = enriched.filter(row => row.effective === 'unknown' || row.presumed).length
  const toggle = (id: string) => setSelected(current => { const next = new Set(current); next.has(id) ? next.delete(id) : next.add(id); return next })
  const toggleVisible = () => setSelected(current => current.size === visible.length && visible.every(row => current.has(row.person.id)) ? new Set() : new Set(visible.map(row => row.person.id)))

  if (!isAdmin) return <div className="living-review-denied" role="alert">Administrator access is required to review or edit living status.</div>
  return <section className="living-review" aria-label="Living Status Review">
    <header className="living-review-intro"><div><p className="eyebrow">Family archive · private records</p><h3>Living Status Review</h3><p>Review recorded statuses and unconfirmed suggestions. Suggestions never change a profile until an administrator confirms them.</p></div><button className="admin-quiet-action" onClick={() => void load()} disabled={loading}>↻ Refresh</button></header>
    <div className="living-review-totals"><article><strong>{totals.living}</strong><span>Confirmed living</span></article><article><strong>{totals.presumed}</strong><span>Presumed living · suggestion</span></article><article><strong>{totals.deceased}</strong><span>Deceased</span></article><article><strong>{totals.unknown}</strong><span>Unknown</span></article></div>
    <p className="living-review-note">Presumed living is a review suggestion for profiles born within the last 100 years with no recorded death. It is not saved as a status. Profiles with incomplete or conflicting evidence remain available for manual review.</p>
    <div className="living-review-filters"><label>Search names<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or previous surname" /></label><label>Surname<select value={surname} onChange={event => setSurname(event.target.value)}><option value="all">All surnames</option>{surnameOptions.map(value => <option key={value}>{value}</option>)}</select></label><label>Age<select value={ageBand} onChange={event => setAgeBand(event.target.value)}><option value="all">All ages</option><option value="0-17">Under 18</option><option value="18-39">18–39</option><option value="40-64">40–64</option><option value="65+">65 and over</option></select></label><label>Status<select value={statusFilter} onChange={event => setStatusFilter(event.target.value as StatusFilter)}><option value="all">Requires review ({requiringReview})</option><option value="confirmed-living">Confirmed living</option><option value="presumed-living">Presumed living</option><option value="deceased">Deceased</option><option value="unknown">Unknown</option></select></label><label>Sort by<select value={sort} onChange={event => setSort(event.target.value as typeof sort)}><option value="name">Name</option><option value="birth">Birth date</option><option value="age">Age</option></select></label></div>
    <div className="living-review-bulk"><label><input type="checkbox" checked={visible.length > 0 && visible.every(row => selected.has(row.person.id))} onChange={toggleVisible} /> Select visible ({visible.length})</label><span>{selected.size} selected</span><div>{(['living','deceased','unknown'] as const).map(status => <button key={status} disabled={!selected.size} onClick={() => void updateStatuses([...selected], status, true)}>Set selected {status}</button>)}</div></div>
    {error && <p className="admin-error" role="alert">{error}</p>}{message && <p className="admin-success" role="status">{message}</p>}
    {loading ? <p className="admin-empty">Loading family status records…</p> : error && !people.length ? null : !visible.length ? <p className="admin-empty">No relatives match these filters.</p> : <div className="living-review-list">{visible.map(({ person, personEvents, effective, presumed, age }) => <article key={person.id} className="living-review-row"><label className="living-review-select"><input type="checkbox" checked={selected.has(person.id)} onChange={() => toggle(person.id)} aria-label={`Select ${person.given_names} ${person.surname}`} /></label><span className="living-review-avatar">{person.portrait ? <img src={person.portrait} alt="" loading="lazy" /> : `${person.given_names[0] ?? ''}${person.surname[0] ?? ''}`}</span><div className="living-review-person"><strong>{person.given_names} {person.surname}</strong><small>Born {displayDate(person, 'birth')} · {age === null ? 'Age not available' : `${age} ${person.birth_date_precision === 'exact' ? 'years' : 'estimated years'}`}</small><small>{person.death_date || person.death_date_text || person.death_date_end ? `Died ${displayDate(person, 'death')}` : 'No death recorded'} · Current status: {person.living_status}</small></div><span className={`living-review-badge ${presumed ? 'suggested' : effective}`}><b>{presumed ? 'Presumed living' : effective === 'living' ? 'Confirmed living' : effective === 'deceased' ? 'Deceased' : 'Unknown'}</b>{presumed && <small>Suggestion only</small>}</span><div className="living-review-actions">{(['living','deceased','unknown'] as const).map(status => <button key={status} className={person.living_status === status ? 'selected' : ''} disabled={person.living_status === status} onClick={() => void updateStatuses([person.id], status, false)}>{status === 'living' ? 'Living' : status === 'deceased' ? 'Deceased' : 'Unknown'}</button>)}</div>{personEvents.some(event => event.family_event_people?.some(link => link.family_member_id === person.id)) && effective === 'deceased' && <small className="living-review-evidence">Death event is linked to this profile.</small>}</article>)}</div>}
  </section>
}
