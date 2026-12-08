import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { InteractiveFamilyMap, type MapFocus } from '../components/InteractiveFamilyMap'
import { createFamilyMediaPreviewUrlMaps } from '../lib/privateMedia'
import { familyMapColors as colors, groupFamilyMapResidents, inferMapLivingStatus, resolveMapLocation, type FamilyMapEvent, type FamilyMapGroup, type FamilyMapLocation, type FamilyMapPerson } from '../lib/familyMap'

const fullName = (person: FamilyMapPerson) => `${person.given_names} ${person.surname}`.trim() || 'Name not recorded'
const initials = (person: FamilyMapPerson) => `${person.given_names.trim()[0] ?? ''}${person.surname.trim()[0] ?? ''}`.toLocaleUpperCase() || '?'
const placeLine = (location: FamilyMapLocation) => location.private_formatted_address || (location.address_display_mode === 'full_address' && location.display_address) || [location.label, location.region, location.country].filter(Boolean).join(', ')
const statusLabel = (value: string) => value === 'deceased' ? 'Deceased' : 'Presumed living'
const mapUiStorageKey = 'todd-family-map-ui-state'
type SavedMapUi = { status: 'all' | 'living' | 'deceased'; query: string; selectedLocationId: string | null }
function readMapUi(): SavedMapUi | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(mapUiStorageKey) ?? 'null') as Partial<SavedMapUi> | null
    const requestedLocation = window.sessionStorage.getItem('todd-family-map-selected-location')
    if (requestedLocation) return { status: 'all', query: '', selectedLocationId: requestedLocation }
    if (!value || !['all', 'living', 'deceased'].includes(value.status ?? '')) return null
    return { status: value.status!, query: typeof value.query === 'string' ? value.query : '', selectedLocationId: typeof value.selectedLocationId === 'string' ? value.selectedLocationId : null }
  } catch { return null }
}
function writeMapUi(value: SavedMapUi) { try { window.sessionStorage.setItem(mapUiStorageKey, JSON.stringify(value)) } catch { /* Map browsing remains available without session storage. */ } }

export function FamilyMap({ onPersonSelect }: { onPersonSelect: (id: string) => void }) {
  const { client, membership } = useAuth()
  const { actualRole, effectiveRole } = useViewAs()
  const familyId = membership?.family_id
  const isAdmin = actualRole === 'administrator' && effectiveRole === 'administrator'
  const previewingMember = actualRole === 'administrator' && effectiveRole !== 'administrator'
  const [people, setPeople] = useState<FamilyMapPerson[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState(() => readMapUi()?.query ?? '')
  const [status, setStatus] = useState<'all' | 'living' | 'deceased'>(() => readMapUi()?.status ?? 'all')
  const [selected, setSelected] = useState<FamilyMapGroup | null>(null)
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(() => readMapUi()?.selectedLocationId ?? null)
  const [tileError, setTileError] = useState(false)
  const [focus, setFocus] = useState<MapFocus | null>(null)
  const [resetToken, setResetToken] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    if (!client || !familyId) { setLoading(false); return }
    setLoading(true)
    setError('')
    const [personResult, locationResult, eventResult, linkResult, portraitResult, privateLocationResult] = await Promise.all([
      client.from('family_members').select('id,given_names,surname,maiden_or_previous_names,alternate_names,living_status,birth_location_id,death_location_id,death_date,death_date_text,residence_location_id,moderation_status').eq('family_id', familyId).order('surname').order('given_names'),
      client.from('family_locations').select('id,label,place_text,region,country,latitude,longitude,location_kind,sensitivity,moderation_status,address_display_mode,display_address').eq('family_id', familyId).order('label'),
      client.from('family_events').select('id,event_type,event_date,event_date_end,location_id,place_text,created_at,sensitivity,moderation_status').eq('family_id', familyId).order('event_date', { ascending: false, nullsFirst: false }),
      client.from('family_event_people').select('event_id,family_member_id').eq('family_id', familyId),
      client.from('family_member_profile_media').select('family_member_id,media_id').eq('family_id', familyId),
      isAdmin ? client.from('family_location_private_details').select('location_id,formatted_address,exact_latitude,exact_longitude').eq('family_id', familyId) : Promise.resolve({ data: [], error: null }),
    ])
    if (personResult.error || locationResult.error || privateLocationResult.error) {
      setError('Family location details are unavailable under the current account permissions.')
      setPeople([])
      setLoading(false)
      return
    }
    const privateByLocation = new Map((privateLocationResult.data ?? []).map((detail) => [detail.location_id, detail]))
    const requestedLocation = (() => { try { return window.sessionStorage.getItem('todd-family-map-selected-location') } catch { return null } })()
    const visibleLocations = (locationResult.data ?? []).filter((location) => (!previewingMember || (
      location.moderation_status === 'approved' && location.address_display_mode !== 'full_address' && location.display_address == null
      && !/\d/.test(location.label ?? '') && !/\d/.test(location.place_text ?? '')
    )) && (!requestedLocation || location.id === requestedLocation))
    const locationsRows = (visibleLocations as FamilyMapLocation[]).map((location) => {
      const detail = privateByLocation.get(location.id)
      return detail && isAdmin ? { ...location, latitude: detail.exact_latitude, longitude: detail.exact_longitude, private_formatted_address: detail.formatted_address } : location
    })
    const locationById = new Map(locationsRows.map(location => [location.id, location]))
    const eventMap = new Map<string, FamilyMapEvent[]>()
    if (!eventResult.error && !linkResult.error) {
      const eventById = new Map((eventResult.data ?? []).filter((row) => !previewingMember || (row.moderation_status === 'approved' && row.sensitivity === 'general' && !/\d/.test(row.place_text ?? ''))).map(row => [row.id, row]))
      for (const link of linkResult.data ?? []) {
        const event = eventById.get(link.event_id)
        if (!event) continue
        const rows = eventMap.get(link.family_member_id) ?? []
        rows.push({ ...event, family_member_id: link.family_member_id } as FamilyMapEvent)
        eventMap.set(link.family_member_id, rows)
      }
    }
    const photos: Record<string, string> = {}
    if (!portraitResult.error && portraitResult.data?.length) {
      try {
        const urls = await createFamilyMediaPreviewUrlMaps(client, familyId, portraitResult.data.map(row => row.media_id))
        for (const row of portraitResult.data) if (urls.thumbnailUrls[row.media_id] || urls.originalUrls[row.media_id]) photos[row.family_member_id] = urls.thumbnailUrls[row.media_id] ?? urls.originalUrls[row.media_id]
      } catch { /* Keep the initials fallback when private portraits cannot be renewed. */ }
    }
    const next = ((personResult.data ?? []).filter((person) => !previewingMember || person.moderation_status === 'approved') as Omit<FamilyMapPerson, 'location' | 'photo' | 'location_source'>[]).map(person => {
      const events = eventMap.get(person.id) ?? []
      const hasDeath = events.some(event => ['death', 'deat'].includes(event.event_type.toLocaleLowerCase()))
      // This display-only classification intentionally leaves imported and privacy-sensitive source fields untouched.
      const living_status = inferMapLivingStatus(person, hasDeath)
      const place = resolveMapLocation({ ...person, living_status }, events, locationById, isAdmin)
      return { ...person, living_status, location: place.location, location_source: place.source, photo: photos[person.id] }
    })
    setPeople(next)
    setLoading(false)
  }, [client, familyId, isAdmin, previewingMember])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!client || !familyId || !people.length) return
    let active = true
    const refresh = async () => {
      const { data } = await client.from('family_member_profile_media').select('family_member_id,media_id').eq('family_id', familyId)
      if (!active || !data?.length) return
      try {
        const urls = await createFamilyMediaPreviewUrlMaps(client, familyId, data.map(row => row.media_id))
        if (active) setPeople(current => current.map(person => {
          const mediaId = data.find(row => row.family_member_id === person.id)?.media_id
          return { ...person, photo: mediaId ? urls.thumbnailUrls[mediaId] ?? urls.originalUrls[mediaId] ?? person.photo : person.photo }
        }))
      } catch { /* Existing signed images stay visible until the next refresh. */ }
    }
    const timer = window.setInterval(() => void refresh(), 45_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [client, familyId, people.length])

  const visiblePeople = useMemo(() => status === 'all' ? people : people.filter(person => person.living_status === status), [people, status])
  const groups = useMemo(() => groupFamilyMapResidents(visiblePeople, isAdmin), [visiblePeople, isAdmin])
  const locatedIds = useMemo(() => new Set(groups.flatMap(group => group.people.map(person => person.id))), [groups])
  const notMapped = useMemo(() => visiblePeople.filter(person => !locatedIds.has(person.id)), [visiblePeople, locatedIds])
  const matches = useMemo(() => visiblePeople.filter(person => `${fullName(person)} ${(person.maiden_or_previous_names ?? []).join(' ')} ${(person.alternate_names ?? []).join(' ')} ${person.location?.label ?? ''} ${person.location?.region ?? ''} ${person.location?.country ?? ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [visiblePeople, query])

  useEffect(() => {
    if (!selectedLocationId || !groups.length) return
    const group = groups.find((item) => item.location.id === selectedLocationId)
    if (group) { setSelected(group); setSelectedLocationId(group.location.id) }
  }, [groups, selectedLocationId])
  useEffect(() => { writeMapUi({ status, query, selectedLocationId }); try { window.sessionStorage.removeItem('todd-family-map-selected-location') } catch { /* Map selection continues in memory. */ } }, [status, query, selectedLocationId])

  const focusPerson = (person: FamilyMapPerson) => {
    const location = person.location
    if (!location || location.latitude === null || location.longitude === null) return
    const group = groups.find(item => item.people.some(member => member.id === person.id))
    if (group) setSelected(group)
    setFocus({ lat: location.latitude, lng: location.longitude, token: Date.now() })
  }
  const handleGroup = (group: FamilyMapGroup) => {
    setSelected(group)
    setSelectedLocationId(group.location.id)
    setFocus({ lat: group.location.latitude!, lng: group.location.longitude!, token: Date.now() })
  }
  const handlePersonMarker = (personId: string) => {
    const group = groups.find((item) => item.people.some((person) => person.id === personId))
    if (group) { setSelected(group); setSelectedLocationId(group.location.id); writeMapUi({ status, query, selectedLocationId: group.location.id }) }
    onPersonSelect(personId)
  }
  const reset = () => {
    setSelected(null)
    setSelectedLocationId(null)
    setFocus(null)
    setResetToken(value => value + 1)
  }
  const changeStatus = (value: 'all' | 'living' | 'deceased') => { setStatus(value); setSelected(null); setSelectedLocationId(null); writeMapUi({ status: value, query, selectedLocationId: null }); setFocus(null); setResetToken(token => token + 1) }
  const toggleFullscreen = async () => {
    if (!stageRef.current) return
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await stageRef.current.requestFullscreen()
    } catch { /* Fullscreen may be unavailable; the map remains usable inline. */ }
  }
  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === stageRef.current)
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])

  return <section className="family-map-page">
    <header className="family-map-heading"><div><p className="eyebrow">People · homes · places</p><h1>Family Map</h1><p>Browse family locations on a detailed world map. Residence history is preferred; birthplace, death place and other historical locations remain labelled by source.</p></div><button type="button" className="admin-quiet-action" onClick={reset}>Reset map view</button></header>
    <div className="family-map-filters">
      <label>Living status<select value={status} onChange={event => changeStatus(event.target.value as typeof status)}><option value="all">Everyone</option><option value="living">Presumed living</option><option value="deceased">Deceased</option></select></label>
      <label className="family-map-search">Search family members<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name, maiden name, town or country" autoComplete="off" /></label>
      <div className="family-map-search-results">{query && matches.slice(0, 8).map(person => <button type="button" key={person.id} onClick={() => focusPerson(person)} disabled={!person.location}>{fullName(person)}<small>{person.location ? `${placeLine(person.location)} · ${person.location_source}` : 'No mapped location'}</small></button>)}</div>
    </div>
    <div className="family-map-legend" aria-label="Map legend"><span><i style={{ background: colors.living }} />Presumed living</span><span><i style={{ background: colors.deceased }} />Deceased</span><span><i className="family-map-legend-mixed" style={{ background: colors.mixed }} />Mixed-status location</span></div>
    <div className={`family-map-stage${fullscreen ? ' is-fullscreen' : ''}`} ref={stageRef}>
      <InteractiveFamilyMap groups={groups} focus={focus} resetToken={resetToken} onGroupSelect={handleGroup} onPersonSelect={handlePersonMarker} onTileStatus={(value) => setTileError(value === 'error')} storageKey="todd-family-2d-map-view" />
      {tileError && <div className="family-map-tile-warning" role="status"><strong>Map tiles are temporarily unavailable.</strong><span>Family locations and filters are unchanged. Use the searchable location directory below while the base map reconnects.</span></div>}
      <div className="family-map-controls"><button type="button" onClick={toggleFullscreen} aria-label={fullscreen ? 'Exit fullscreen map' : 'View map fullscreen'}>{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</button><button type="button" onClick={reset}>Reset view</button></div>
      {!groups.length && !loading && <div className="family-map-no-markers"><strong>No mapped locations in this selection.</strong><span>Existing place names are matched against a small offline gazetteer. Unmatched or ambiguous locations remain in the review list below; source records are not changed.</span></div>}
      {selected && <aside className="family-map-location-card" aria-live="polite"><button type="button" aria-label="Close location details" onClick={() => { setSelected(null); setSelectedLocationId(null) }}>×</button><p className="eyebrow">{selected.people.length} family member{selected.people.length === 1 ? '' : 's'}</p><h2>{placeLine(selected.location)}</h2><ul>{selected.people.map(person => <li key={person.id}><button type="button" className="family-map-person" onClick={() => onPersonSelect(person.id)}>{person.photo ? <img src={person.photo} alt="" className={`status-${person.living_status}`} /> : <span className={`family-map-initials status-${person.living_status}`}>{initials(person)}</span>}<span><strong>{fullName(person)}</strong><small>{[person.location_source, statusLabel(person.living_status)].filter(Boolean).join(' · ')}</small></span><b aria-hidden="true">↗</b></button></li>)}</ul></aside>}
    </div>
    <p className="family-map-privacy-note">Family names, photographs and records stay in this local website. OpenStreetMap receives only map-tile requests for the visible area; the site does not send it family names or marker records.</p>
    <section className="family-map-directory"><div><p className="eyebrow">Accessible location directory</p><h2>Family members and locations</h2><p>Choose a person to centre the map; use Open profile to view their private family record.</p></div>{loading ? <p className="private-loading">Loading private family locations…</p> : error ? <p className="admin-error" role="alert">{error}</p> : matches.some(person => person.location) ? <ul>{matches.filter(person => person.location).map(person => <li key={person.id}><div className="family-map-directory-row"><button type="button" className="family-map-focus-person" onClick={() => focusPerson(person)}><span><strong>{fullName(person)}</strong><small>{placeLine(person.location!)} · {person.location_source}</small></span><small>{statusLabel(person.living_status)}</small></button><button type="button" className="family-map-open-profile" onClick={() => onPersonSelect(person.id)}>Open profile ↗</button></div></li>)}</ul> : <p className="family-map-empty">No locations are visible for this selection.</p>}</section>
    <section className="family-map-unrecorded"><div><p className="eyebrow">Family location review</p><h2>Locations not shown on map</h2><p>These people remain searchable here; their source records and privacy settings are unchanged.</p></div>{notMapped.length ? <ul>{notMapped.map(person => <li key={person.id}><span><strong>{fullName(person)}</strong><small>{person.location ? `${person.location_source ?? 'Recorded place'} · no matched map coordinate` : 'No suitable recorded place'}</small></span><button className="family-map-open-profile" type="button" onClick={() => onPersonSelect(person.id)}>Open profile ↗</button></li>)}</ul> : <p className="family-map-empty">All people in this view have a mapped location.</p>}</section>
  </section>
}
