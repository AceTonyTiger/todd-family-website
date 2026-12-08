import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { createFamilyMediaPreviewUrlMaps } from '../lib/privateMedia'
import { classifyLifeStatus, countBy, dateMonth, dateYear, familyGenerationCount, largestRecordedFamily, personLifespan, recordedMarriageCount, usableRecordedBirthYear, type StatsEvent, type StatsLocation, type StatsPerson, type StatsRelationship } from '../lib/familyStatistics'
import './family-statistics.css'

type Media = { id: string; media_kind: string; album_id?: string | null; title?: string; historical_story?: string; sensitivity?: string }
type Story = { id: string; feature_key?: string; sensitivity?: string; moderation_status?: string }
type DashboardData = { people: StatsPerson[]; relations: StatsRelationship[]; events: StatsEvent[]; locations: StatsLocation[]; media: Media[]; albums: Story[]; sources: Story[]; citations: Story[]; stories: Story[]; profileMedia: Array<{ family_member_id: string; media_id: string }> }
const months = ['January','February','March','April','May','June','July','August','September','October','November','December']
const title = (value: string) => value.trim().replace(/\s+/g, ' ').replace(/\b\p{L}/gu, letter => letter.toLocaleUpperCase())
const yearLabel = (person?: StatsPerson) => person ? [dateYear(person.birth_date), dateYear(person.death_date)].filter(Boolean).join('–') || 'Dates not recorded' : ''
const placeName = (location?: StatsLocation) => location?.label || location?.place_text || ''
const safeLocation = (location: StatsLocation) => [placeName(location), location.region, location.country].filter(Boolean).join(', ')
const blankData: DashboardData = { people: [], relations: [], events: [], locations: [], media: [], albums: [], sources: [], citations: [], stories: [], profileMedia: [] }

function BarChart({ title: heading, rows, onSelect }: { title: string; rows: Array<[string, number]>; onSelect?: (label: string) => void }) {
  const max = Math.max(1, ...rows.map(([, value]) => value))
  return <section className="stats-panel"><h2>{heading}</h2>{rows.length ? <div className="stats-bars">{rows.map(([label, value]) => <button key={label} className="stats-bar-row" onClick={() => onSelect?.(label)} disabled={!onSelect} aria-label={`${label}: ${value}`}><span>{label}</span><i><b style={{ width: `${Math.max(3, value / max * 100)}%` }} /></i><strong>{value}</strong></button>)}</div> : <p className="stats-empty">No recorded information yet.</p>}</section>
}

function PersonDiscovery({ eyebrow, label, person, onOpen }: { eyebrow: string; label: string; person?: StatsPerson; onOpen: (id: string) => void }) {
  return <article className="stats-discovery"><small>{eyebrow}</small><span className="stats-discovery-label">{label}</span>{person ? <button onClick={() => onOpen(person.id)}>{person.photo ? <img src={person.photo} alt="" /> : <i>{`${person.given_names[0] ?? ''}${person.surname[0] ?? ''}`.toLocaleUpperCase()}</i>}<span><strong>{title(`${person.given_names} ${person.surname}`)}</strong><small>{yearLabel(person)}</small></span><b>↗</b></button> : <span className="stats-discovery-missing">Not enough recorded information</span>}</article>
}

export function FamilyStatistics({ onNavigate, onOpenProfile }: { onNavigate: (page: string) => void; onOpenProfile: (id: string) => void }) {
  const { client, membership } = useAuth()
  const { actualRole } = useViewAs()
  const familyId = membership?.family_id
  const admin = actualRole === 'administrator'
  const [data, setData] = useState<DashboardData>(blankData)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(async () => {
    if (!client || !familyId) { setLoading(false); return }
    setError('')
    const [people, relations, events, locations, media, albums, sources, citations, stories, profiles] = await Promise.all([
      client.from('family_members').select('id,given_names,surname,maiden_or_previous_names,birth_date,birth_date_end,birth_date_text,birth_date_precision,death_date,death_date_end,death_date_text,death_date_precision,living_status,birth_location_id,moderation_status').eq('family_id', familyId),
      client.from('family_relationships').select('id,person_1_id,person_2_id,relationship_type,start_date,end_date,start_date_text,end_date_text,moderation_status').eq('family_id', familyId),
      client.from('family_events').select('id,event_type,event_date,event_date_end,event_date_text,event_date_precision,place_text,location_id,moderation_status,sensitivity,family_event_people(family_member_id)').eq('family_id', familyId),
      client.from('family_locations').select('id,label,place_text,region,country,latitude,longitude,moderation_status,sensitivity,address_display_mode,display_address').eq('family_id', familyId),
      client.from('family_media_references').select('id,media_kind,album_id,title,historical_story,sensitivity').eq('family_id', familyId),
      client.from('family_media_albums').select('id,sensitivity').eq('family_id', familyId),
      client.from('family_sources').select('id,sensitivity').eq('family_id', familyId),
      client.from('family_source_citations').select('id').eq('family_id', familyId),
      client.from('family_site_content').select('id,feature_key').eq('family_id', familyId).eq('feature_key', 'family-stories'),
      client.from('family_member_profile_media').select('family_member_id,media_id').eq('family_id', familyId),
    ])
    const requiredErrors = [people.error, relations.error, events.error, locations.error, media.error, albums.error, sources.error, citations.error, profiles.error, stories.error]
    if (requiredErrors.some(Boolean)) { setError('Family statistics are unavailable under the current account permissions.'); setLoading(false); return }
    let visiblePeople = (people.data ?? []) as StatsPerson[]
    let visibleRelations = (relations.data ?? []) as StatsRelationship[]
    let visibleEvents = (events.data ?? []) as StatsEvent[]
    let visibleLocations = (locations.data ?? []) as StatsLocation[]
    let visibleMedia = (media.data ?? []) as Media[]
    let visibleAlbums = (albums.data ?? []) as Story[]
    let visibleSources = (sources.data ?? []) as Story[]
    let visibleCitations = (citations.data ?? []) as Story[]
    let visibleStories = (stories.data ?? []) as Story[]
    let profileMedia = profiles.data ?? []
    if (!admin) {
      visiblePeople = visiblePeople.filter(row => row.moderation_status === 'approved')
      const ids = new Set(visiblePeople.map(row => row.id))
      visibleRelations = visibleRelations.filter(row => row.moderation_status === 'approved' && ids.has(row.person_2_id) && (!row.person_1_id || ids.has(row.person_1_id)))
      const visibleEventIds = new Set(visibleEvents.filter(row => row.moderation_status === 'approved' && row.sensitivity === 'general').map(row => row.id))
      visibleEvents = visibleEvents.filter(row => visibleEventIds.has(row.id)).map(row => ({ ...row, family_event_people: row.family_event_people?.filter(link => ids.has(link.family_member_id)) ?? [] }))
      visibleLocations = visibleLocations.filter(row => row.moderation_status === 'approved' && row.sensitivity === 'general' && row.address_display_mode !== 'full_address' && !row.display_address && !/\d/.test(`${row.label} ${row.place_text ?? ''}`))
      visibleAlbums = visibleAlbums.filter(row => row.sensitivity === 'general')
      visibleSources = visibleSources.filter(row => row.sensitivity === 'general')
      visibleStories = visibleStories.filter(row => row.moderation_status === 'approved' && row.sensitivity === 'general')
      profileMedia = profileMedia.filter(row => ids.has(row.family_member_id) && visibleMedia.some(mediaRow => mediaRow.id === row.media_id))
    }
    // Profiles only receive signed URLs for media independently visible to this account.
    let photoByPerson: Record<string, string> = {}
    if (profileMedia.length) {
      try {
        const urls = await createFamilyMediaPreviewUrlMaps(client, familyId, profileMedia.map(row => row.media_id))
        for (const row of profileMedia) if (urls.thumbnailUrls[row.media_id] || urls.originalUrls[row.media_id]) photoByPerson[row.family_member_id] = urls.thumbnailUrls[row.media_id] ?? urls.originalUrls[row.media_id]
      } catch { /* Profile links remain useful without a thumbnail URL. */ }
    }
    visiblePeople = visiblePeople.map(person => ({ ...person, photo: photoByPerson[person.id] }))
    setData({ people: visiblePeople, relations: visibleRelations, events: visibleEvents, locations: visibleLocations, media: visibleMedia, albums: visibleAlbums, sources: visibleSources, citations: visibleCitations, stories: visibleStories, profileMedia: profileMedia as DashboardData['profileMedia'] })
    setLoading(false)
  }, [client, familyId, admin])

  useEffect(() => { setLoading(true); void load() }, [load])
  useEffect(() => {
    if (!client || !familyId) return
    const channel = client.channel(`family-statistics-${familyId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'family_members', filter: `family_id=eq.${familyId}` }, () => setRefreshKey(key => key + 1)).on('postgres_changes', { event: '*', schema: 'public', table: 'family_relationships', filter: `family_id=eq.${familyId}` }, () => setRefreshKey(key => key + 1)).on('postgres_changes', { event: '*', schema: 'public', table: 'family_events', filter: `family_id=eq.${familyId}` }, () => setRefreshKey(key => key + 1)).on('postgres_changes', { event: '*', schema: 'public', table: 'family_locations', filter: `family_id=eq.${familyId}` }, () => setRefreshKey(key => key + 1)).on('postgres_changes', { event: '*', schema: 'public', table: 'family_media_references', filter: `family_id=eq.${familyId}` }, () => setRefreshKey(key => key + 1)).on('postgres_changes', { event: '*', schema: 'public', table: 'family_media_albums', filter: `family_id=eq.${familyId}` }, () => setRefreshKey(key => key + 1)).on('postgres_changes', { event: '*', schema: 'public', table: 'family_sources', filter: `family_id=eq.${familyId}` }, () => setRefreshKey(key => key + 1)).on('postgres_changes', { event: '*', schema: 'public', table: 'family_site_content', filter: `family_id=eq.${familyId}` }, () => setRefreshKey(key => key + 1)).subscribe()
    const timer = window.setInterval(() => setRefreshKey(key => key + 1), 45_000)
    return () => { void client.removeChannel(channel); window.clearInterval(timer) }
  }, [client, familyId])
  useEffect(() => { void load() }, [load, refreshKey])

  const calculated = useMemo(() => {
    const { people, relations, events, locations, media } = data
    const marriages = relations.filter(row => ['spouse', 'partner'].includes(row.relationship_type))
    const marriageEvents = events.filter(row => ['marriage', 'wedding'].includes(row.event_type))
    const deceased = people.filter(person => classifyLifeStatus(person, events) === 'deceased')
    const living = people.filter(person => classifyLifeStatus(person, events) === 'living')
    const unknownStatus = people.filter(person => classifyLifeStatus(person, events) === 'unknown')
    const lifespanRows = people.map(person => ({ person, years: personLifespan(person, events) })).filter((row): row is { person: StatsPerson; years: number } => row.years !== null)
    const exactApproxBirths = people.filter(person => usableRecordedBirthYear(person) !== null)
    const birthCenturies = countBy(exactApproxBirths.map(person => `${Math.floor((usableRecordedBirthYear(person)! - 1) / 100) * 100 + 1}s`))
    const decadeRows = countBy(exactApproxBirths.map(person => `${Math.floor(usableRecordedBirthYear(person)! / 10) * 10}s`))
    const birthMonths = countBy(people.filter(person => ['exact','month'].includes(person.birth_date_precision ?? 'exact') && !person.birth_date_end).map(person => dateMonth(person.birth_date)).filter((month): month is number => month !== null).map(month => months[month - 1]))
    const surnameRows = countBy(people.map(person => person.surname.trim()).filter(Boolean))
    const givenRows = countBy(people.map(person => person.given_names.trim().split(/\s+/)[0]).filter(Boolean).map(name => title(name)))
    const locationById = new Map(locations.map(location => [location.id, location]))
    const birthLocations = people.map(person => person.birth_location_id ? locationById.get(person.birth_location_id) : undefined).filter((location): location is StatsLocation => Boolean(location))
    const commonBirthplaces = countBy(birthLocations.map(location => safeLocation(location)).filter(Boolean))
    const countries = countBy(birthLocations.map(location => location.country?.trim() ?? '').filter(Boolean))
    const townCities = countBy(birthLocations.map(location => placeName(location)).filter(Boolean))
    const decades = countBy(marriageEvents.filter(event => ['exact','year','month','approximate'].includes(event.event_date_precision ?? 'exact') && !event.event_date_end).map(event => dateYear(event.event_date)).filter((year): year is number => year !== null).map(year => `${Math.floor(year / 10) * 10}s`))
    const distribution = countBy(lifespanRows.map(row => `${Math.floor(row.years / 10) * 10}–${Math.floor(row.years / 10) * 10 + 9}`)).sort((a,b) => Number(a[0].split('–')[0]) - Number(b[0].split('–')[0]))
    const earliest = [...exactApproxBirths].sort((a,b) => (a.birth_date ?? '').localeCompare(b.birth_date ?? ''))[0]
    const livingOldest = [...living].filter(person => usableRecordedBirthYear(person) !== null).sort((a,b) => (a.birth_date ?? '').localeCompare(b.birth_date ?? ''))[0]
    const longest = [...lifespanRows].sort((a,b) => b.years - a.years)[0]
    const children = largestRecordedFamily(people, relations)
    const longMarriage = [...marriages].filter(row => row.start_date && row.end_date && !row.start_date_text && !row.end_date_text && dateYear(row.start_date) !== null && dateYear(row.end_date) !== null && dateYear(row.end_date)! >= dateYear(row.start_date)!).map(row => ({ row, years: dateYear(row.end_date)! - dateYear(row.start_date)! })).sort((a,b) => b.years-a.years)[0]
    const availablePeople = new Set(people.map(person => person.id))
    const parentChildren = relations.filter(row => row.relationship_type === 'parent' && row.person_1_id && availablePeople.has(row.person_1_id) && availablePeople.has(row.person_2_id))
    const incomplete = {
      noPhoto: people.filter(person => !data.profileMedia.some(row => row.family_member_id === person.id)),
      noBirthDate: people.filter(person => !person.birth_date && !person.birth_date_text),
      noBirthplace: people.filter(person => !person.birth_location_id),
      noParents: people.filter(person => !parentChildren.some(row => row.person_2_id === person.id)),
      other: people.filter(person => !person.given_names.trim() || !person.surname.trim() || classifyLifeStatus(person, events) === 'unknown'),
    }
    const birthByDecade = [...decadeRows].sort((a,b) => Number(a[0]) - Number(b[0]))
    const generationCount = familyGenerationCount(people, relations)
    const locationIds = new Map(locations.map(location => [safeLocation(location), location.id]))
    const marriageCount = recordedMarriageCount(relations, events)
    return { people, relations, events, media, marriages, marriageEvents, marriageCount, deceased, living, unknownStatus, lifespanRows, birthCenturies, birthByDecade, birthMonths, surnameRows, givenRows, commonBirthplaces, countries, townCities, decades, distribution, earliest, livingOldest, longest, children, longMarriage, incomplete, generationCount, locationIds }
  }, [data])

  const directory = (query?: string, kind = 'search') => { try { sessionStorage.setItem('todd-family-statistics-filter', query ?? ''); sessionStorage.setItem('todd-family-statistics-filter-kind', kind) } catch { /* Navigation remains available without saved filter. */ }; onNavigate('family-members') }
  const goPlace = (label: string) => { const locationId = calculated.locationIds.get(label); if (locationId) { try { sessionStorage.setItem('todd-family-map-selected-location', locationId) } catch { /* The map opens at its default view. */ }; onNavigate('family-map') } }
  const personList = (people: StatsPerson[]) => people.map(person => <button key={person.id} onClick={() => onOpenProfile(person.id)}>{title(`${person.given_names} ${person.surname}`)}{yearLabel(person) && <small>{yearLabel(person)}</small>}</button>)

  const cards: Array<[string, number, () => void]> = [
    ['Family members', calculated.people.length, () => directory('', 'all')], ['Living relatives', calculated.living.length, () => directory('', 'living')], ['Deceased relatives', calculated.deceased.length, () => directory('', 'deceased')], ['Unknown status', calculated.unknownStatus.length, () => directory('', 'unknown')], ['Generations', calculated.generationCount, () => onNavigate('family-tree')], ['Relationships', calculated.relations.length, () => onNavigate('family-tree')], ['Recorded marriages', calculated.marriageCount, () => directory('', 'married')], ['Photographs', calculated.media.filter(item => item.media_kind === 'photo').length, () => onNavigate('photo-albums')], ['Home movies', calculated.media.filter(item => item.media_kind === 'video').length, () => onNavigate('home-movies')], ['Historical documents', calculated.media.filter(item => item.media_kind === 'document').length, () => onNavigate('archive-contributions')], ['Historical sources', data.sources.length, () => onNavigate('timeline')], ['Recorded locations', data.locations.length, () => onNavigate('family-map')],
  ]
  const archiveItems: Array<[string, number, string]> = [['Photographs',calculated.media.filter(item => item.media_kind==='photo').length,'photo-albums'],['Photo albums',data.albums.length,'photo-albums'],['Home movies, including Drive links',calculated.media.filter(item => item.media_kind==='video').length,'home-movies'],['Historical documents',calculated.media.filter(item => item.media_kind==='document').length,'archive-contributions'],['Family memories and stories',data.stories.length,'family-stories'],['Historical sources',data.sources.length,'timeline'],['Recorded life events',calculated.events.length,'timeline']]
  const discoveryRows = [
    ['First recorded', calculated.earliest, calculated.earliest?.birth_date ? `Born ${calculated.earliest.birth_date.slice(0,4)}` : 'Earliest available date', 'Earliest recorded ancestor'],
    ['Living today', calculated.livingOldest, calculated.livingOldest ? `Born ${calculated.livingOldest.birth_date?.slice(0,4)}` : '', 'Oldest living relative'],
    ['Longest life', calculated.longest?.person, calculated.longest ? `${calculated.longest.years} recorded years` : '', 'Longest recorded lifespan'],
  ] as const

  return <section className="family-statistics-page">
    <div className="stats-coastal-banner"><img src="/images/skye-coast.jpg" alt="Scottish coastline" /><div><p>People · places · generations</p><h1>Our Family in Numbers</h1><span>Every figure comes from the records preserved in our family archive.</span></div></div>
    <div className="stats-content">
      {loading && <p className="private-loading">Gathering the family archive statistics…</p>}{error && <p className="private-error" role="alert">{error}</p>}
      {!loading && !error && <>
        <div className="stats-section-heading"><div><p className="eyebrow">Family overview</p><h2>A growing picture of our family</h2></div><small>Updates automatically as records change</small></div>
        <div className="stats-summary-grid">{cards.map(([label,value,action]) => <button className="stats-summary-card" key={label} onClick={action}><span>{label}</span><strong>{value.toLocaleString('en-GB')}</strong><i>Explore ↗</i></button>)}</div>
        <section className="stats-section"><div className="stats-section-heading"><div><p className="eyebrow">Family discoveries</p><h2>Stories revealed by the records</h2></div><small>Some results depend on how complete the records are.</small></div>
          <div className="stats-discovery-grid">{discoveryRows.map(([eyebrow,person,_label,heading]) => <PersonDiscovery key={heading} eyebrow={eyebrow} label={heading} person={person} onOpen={onOpenProfile} />)}
            <article className="stats-discovery"><small>Recorded lives</small><span className="stats-discovery-label">Average recorded lifespan</span><strong className="stats-discovery-number">{calculated.lifespanRows.length ? `${(calculated.lifespanRows.reduce((sum,row)=>sum+row.years,0)/calculated.lifespanRows.length).toFixed(1)} years` : 'Not enough records'}</strong><em>Based on {calculated.lifespanRows.length} complete date pairs</em></article>
            <article className="stats-discovery"><small>Shared lives</small><span className="stats-discovery-label">Longest recorded marriage</span>{calculated.longMarriage ? <button onClick={() => onNavigate('timeline')}><i>♥</i><span><strong>{calculated.longMarriage.years} years recorded</strong><small>{calculated.longMarriage.row.start_date} – {calculated.longMarriage.row.end_date}</small></span><b>↗</b></button> : <span className="stats-discovery-missing">Not enough recorded information</span>}</article>
            <article className="stats-discovery"><small>Family branches</small><span className="stats-discovery-label">Largest family by children</span>{calculated.children.length ? <div className="stats-children-discovery"><strong>{calculated.children.length} recorded children</strong><div>{personList(calculated.children)}</div></div> : <span className="stats-discovery-missing">No parent and child groups recorded</span>}</article>
          </div>
          <div className="stats-common-grid">{[['Most common surname',calculated.surnameRows[0]?.[0],calculated.surnameRows[0]?.[1]],['Most common first name',calculated.givenRows[0]?.[0],calculated.givenRows[0]?.[1]],['Most common birthplace',calculated.commonBirthplaces[0]?.[0],calculated.commonBirthplaces[0]?.[1]],['Most common birth month',calculated.birthMonths[0]?.[0],calculated.birthMonths[0]?.[1]]].map(([heading,value,count]) => <button key={String(heading)} onClick={() => heading === 'Most common birthplace' ? goPlace(String(value)) : directory(String(value ?? ''), heading === 'Most common surname' ? 'surname' : heading === 'Most common first name' ? 'given-name' : 'birth-month')}><small>{heading}</small><strong>{value ?? 'Not recorded'}</strong><span>{count ? `${count} recorded` : 'No matching records'}</span></button>)}</div>
        </section>
        <section className="stats-section"><div className="stats-section-heading"><div><p className="eyebrow">Interactive charts</p><h2>Patterns across the generations</h2></div><small>Select a bar to explore the matching records.</small></div>
          <div className="stats-charts-grid"><BarChart title="Births by century" rows={calculated.birthCenturies} onSelect={label => directory(label,'birth-century')} /><BarChart title="Births by decade" rows={calculated.birthByDecade.slice(-12)} onSelect={label => directory(label,'birth-decade')} /><BarChart title="Births by calendar month" rows={calculated.birthMonths} onSelect={label => directory(label,'birth-month')} /><BarChart title="Most common surnames" rows={calculated.surnameRows.slice(0,8)} onSelect={label => directory(label,'surname')} /><BarChart title="Most common first names" rows={calculated.givenRows.slice(0,8)} onSelect={label => directory(label,'given-name')} /><BarChart title="Recorded lifespan distribution" rows={calculated.distribution} onSelect={label => directory(label,'lifespan')} /><BarChart title="Marriages by decade" rows={calculated.decades} onSelect={label => directory(label,'marriage-decade')} /><BarChart title="Most common birthplaces" rows={calculated.commonBirthplaces.slice(0,8)} onSelect={goPlace} /><div className="stats-panel"><h2>Family life status</h2><button className="stats-status-bar" onClick={() => directory('', 'living')}><span>Confirmed living</span><i><b style={{width:`${calculated.people.length ? calculated.living.length/calculated.people.length*100 : 0}%`}} /></i><strong>{calculated.living.length}</strong></button><button className="stats-status-bar" onClick={() => directory('', 'deceased')}><span>Confirmed deceased</span><i><b className="deceased" style={{width:`${calculated.people.length ? calculated.deceased.length/calculated.people.length*100 : 0}%`}} /></i><strong>{calculated.deceased.length}</strong></button><button className="stats-status-bar" onClick={() => directory('', 'unknown')}><span>Unknown</span><i><b className="unknown" style={{width:`${calculated.people.length ? calculated.unknownStatus.length/calculated.people.length*100 : 0}%`}} /></i><strong>{calculated.unknownStatus.length}</strong></button><p className="stats-chart-note">Unknown profiles remain unclassified. Deceased status requires an explicit status, death date or a death event linked to that person.</p></div></div>
          <p className="stats-method-note">Birth dates marked approximate or by year are counted at their recorded precision. Before/after dates and date ranges are excluded from year and lifespan comparisons when the year could mislead. Counts reflect the visible, approved archive records for your account.</p>
        </section>
        <section className="stats-section"><div className="stats-section-heading"><div><p className="eyebrow">Family geography</p><h2>Places represented in our tree</h2></div><button className="stats-text-link" onClick={() => onNavigate('family-map')}>Open family map ↗</button></div><div className="stats-geography-grid"><div className="stats-panel"><h2>Countries represented</h2>{calculated.countries.length ? calculated.countries.map(([country,count]) => <button className="stats-country-row" key={country} onClick={() => onNavigate('family-map')}><span>{country}</span><strong>{count}</strong><i>Map ↗</i></button>) : <p className="stats-empty">No birth countries recorded.</p>}</div><BarChart title="Most common towns and cities" rows={calculated.townCities.slice(0,12)} onSelect={label => { const match = data.locations.find(location => placeName(location) === label); if (match) goPlace(safeLocation(match)) }} /></div></section>
        <section className="stats-section"><div className="stats-section-heading"><div><p className="eyebrow">Archive statistics</p><h2>What we have preserved</h2></div><small>Archive totals reflect records visible to this account.</small></div><div className="stats-archive-grid">{archiveItems.map(([label,value,page]) => <button key={label} onClick={() => onNavigate(page)}><span>{label}</span><strong>{value.toLocaleString('en-GB')}</strong><i>Browse archive ↗</i></button>)}</div></section>
        <section className="stats-section"><div className="stats-section-heading"><div><p className="eyebrow">Family tree completeness</p><h2>Records ready for another detail</h2></div><small>Open a profile to review or add information.</small></div><div className="stats-completeness-grid">{[['Profiles with photographs',data.people.filter(person=>data.profileMedia.some(row=>row.family_member_id===person.id)).length,'photo'],['Profiles without photographs',calculated.incomplete.noPhoto.length,'no-photo'],['Missing birth dates',calculated.incomplete.noBirthDate.length,'no-birth-date'],['Missing birthplaces',calculated.incomplete.noBirthplace.length,'no-birthplace'],['Missing parent information',calculated.incomplete.noParents.length,'no-parent'],['Other incomplete records',calculated.incomplete.other.length,'incomplete']].map(([label,value,filterKind]) => <button key={String(label)} onClick={() => directory('',String(filterKind))}><span>{label}</span><strong>{Number(value).toLocaleString('en-GB')}</strong><i>Review profiles ↗</i></button>)}</div><p className="stats-method-note">Completeness checks use the visible profile, parent, birthplace and profile-photo links. Records may be partial for historical reasons; this dashboard does not infer missing family details.</p></section>
      </>}
    </div>
  </section>
}
