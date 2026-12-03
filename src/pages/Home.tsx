import { demoPhotos, heroMedia } from '../data/demo'
import { features, type Feature } from '../data/features'
import { Fragment, useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { createFamilyMediaPreviewUrlMaps } from '../lib/privateMedia'
import { publicAssetUrl } from '../lib/publicAssetUrl'
import { SITE_BRAND_NAME } from '../data/branding'
import { maritalStatusForPair, type MaritalEventDate, type MaritalStatus } from '../lib/maritalStatus'
type Props = { onNavigate: (id: string) => void }
type PreviewPerson = { id: string; given_names: string; surname: string; birth_date: string | null; birth_date_text: string | null; birth_date_precision: string; death_date: string | null; death_date_text: string | null; death_date_precision: string; source_sex?: 'M'|'F'|'U' }
type PreviewFamilyUnit = { id: string; partners: PreviewPerson[]; children: PreviewPerson[]; status: MaritalStatus }
type PreviewData = { parents: PreviewPerson[]; focus: PreviewPerson; unions: PreviewFamilyUnit[]; photoByPerson: Record<string, string> }
type HomeEvent = { id: string; title: string; event_type: string; event_date: string | null; event_date_precision: string }
const localTreeStartId = import.meta.env.VITE_LOCAL_TREE_START_PERSON_ID as string | undefined
const parentTypes = ['parent']

function archiveName(person: PreviewPerson) {
  const title = (value: string) => value.trim().toLocaleLowerCase().replace(/(^|[\s'-])\p{L}/gu, (match) => match.toLocaleUpperCase()).replace(/\b(Mc|Mac)([a-z])/g, (_, prefix: string, letter: string) => `${prefix}${letter.toLocaleUpperCase()}`)
  return `${title(person.given_names)} ${title(person.surname)}`.trim() || 'Name not recorded'
}
function PreviewCard({ person, type, photo }: { person: PreviewPerson; type: string; photo?: string }) {
  const name = archiveName(person)
  const year = (date: string | null, text: string | null) => (date ?? text ?? '').match(/(?:^|\D)(1[0-9]{3}|20[0-9]{2}|21[0-9]{2})(?:\D|$)/)?.[1] ?? ''
  const birth = year(person.birth_date, person.birth_date_text)
  const death = year(person.death_date, person.death_date_text)
  const dates = birth && death ? `${birth}–${death}` : birth ? `${birth}–Living` : death ? `?–${death}` : 'Living'
  return <article className="tree-preview-person" aria-label={`${type}: ${name}`}><span className="tree-preview-avatar" aria-hidden="true">{photo ? <img src={photo} alt="" loading="lazy" /> : <span className={`tree-placeholder tree-placeholder-${person.source_sex === 'M' ? 'male' : person.source_sex === 'F' ? 'female' : 'neutral'}`}><svg viewBox="0 0 100 100" focusable="false">{person.source_sex === 'F' ? <><circle cx="50" cy="39" r="20" fill="#e49a7c"/><path d="M25 43c-5-25 9-38 26-38 17 0 28 14 24 39-5-5-8-13-9-22-10 7-24 10-41 9z" fill="#963d27"/><circle cx="78" cy="30" r="9" fill="#963d27"/><path d="M13 100c2-24 17-37 37-37s35 13 37 37z" fill="#b7563b"/></> : person.source_sex === 'M' ? <><circle cx="50" cy="40" r="19" fill="#79abc0"/><path d="M31 38c1-19 11-29 25-27 12 1 18 10 17 24-7-5-16-9-26-9-4 6-9 10-16 12z" fill="#3d4966"/><path d="M13 100c2-24 17-37 37-37s35 13 37 37z" fill="#465875"/></> : <><circle cx="50" cy="38" r="19" fill="#aab7bd"/><path d="M13 100c2-24 17-37 37-37s35 13 37 37z" fill="#687781"/></>}</svg></span>}</span><span className="tree-preview-person-copy"><strong>{name}</strong><small>{dates}</small></span></article>
}

function GenuineTreePreview({ onOpenTree }: { onOpenTree: () => void }) {
  const { client, membership } = useAuth()
  const [preview, setPreview] = useState<PreviewData | null>(null)
  useEffect(() => {
    if (!client || !membership?.family_id) return
    let active = true
    void Promise.all([
      client.from('family_members').select('id,given_names,surname,birth_date,birth_date_text,birth_date_precision,death_date,death_date_text,death_date_precision').eq('family_id', membership.family_id).order('surname').order('given_names'),
      client.from('family_relationships').select('person_1_id,person_2_id,relationship_type,start_date,end_date,start_date_text,end_date_text').eq('family_id', membership.family_id),
      client.from('family_member_profile_media').select('family_member_id,media_id').eq('family_id', membership.family_id),
      client.from('family_media_people').select('family_member_id,media_id,family_media_references!inner(media_kind)').eq('family_id', membership.family_id),
      client.rpc('get_family_tree_source_layout', { p_family_id: membership.family_id }),
    ]).then(async ([memberResult, relationResult, profileResult, linkedPhotoResult, sourceLayoutResult]) => {
      if (!active || memberResult.error || relationResult.error) return
      const people = (memberResult.data ?? []) as PreviewPerson[]
      const relations = relationResult.data ?? []
      const focus = people.find((person) => person.id === localTreeStartId) ?? people[0]
      if (!focus) { setPreview(null); return }
      const byId = new Map(people.map((person) => [person.id, person]))
      const sourceLayout = sourceLayoutResult.data as { groups?: Array<{ parents: string[]; children: string[]; marriage?: MaritalEventDate | null; divorce?: MaritalEventDate | null; separation?: MaritalEventDate | null }>; sex_by_person?: Record<string, string> } | null
      const sourceGroups = sourceLayout?.groups ?? []
      const sourceSex = sourceLayout?.sex_by_person ?? {}
      const displayedPeople = new Set([focus.id])
      const uniquePeople = (ids: Array<string | null | undefined>, limit: number) => [...new Set(ids.filter((id): id is string => Boolean(id)))].map((id) => byId.get(id)).filter((person): person is PreviewPerson => {
        if (!person || displayedPeople.has(person.id)) return false
        displayedPeople.add(person.id)
        return true
      }).slice(0, limit)
      const parents = uniquePeople(sourceGroups.length
        ? sourceGroups.filter((group) => group.children.includes(focus.id)).flatMap((group) => group.parents)
        : relations.filter((row) => parentTypes.includes(row.relationship_type) && row.person_2_id === focus.id).map((row) => row.person_1_id), 2)
      const sourceUnionMap = new Map<string, { id: string; partnerIds: string[]; childIds: string[] }>()
      for (const group of sourceGroups.filter((item) => item.parents.includes(focus.id))) {
        const partnerIds = group.parents.filter((id) => id !== focus.id)
        const key = partnerIds.slice().sort().join('|') || `solo:${focus.id}`
        const previous = sourceUnionMap.get(key)
        sourceUnionMap.set(key, { id: key, partnerIds, childIds: [...new Set([...(previous?.childIds ?? []), ...group.children])] })
      }
      const sourceUnions = [...sourceUnionMap.values()].map((union) => ({ ...union, status: union.partnerIds[0] ? maritalStatusForPair(focus.id, union.partnerIds[0], sourceGroups, relations) : { label: '', caption: '', former: false, separated: false } }))
      const relationshipPartners = [...new Set(relations.filter((row) => ['spouse', 'partner'].includes(row.relationship_type) && (row.person_1_id === focus.id || row.person_2_id === focus.id)).map((row) => row.person_1_id === focus.id ? row.person_2_id : row.person_1_id))]
      const relationshipUnions = relationshipPartners.map((partnerId) => {
        const commonChildren = new Set(relations.filter((row) => parentTypes.includes(row.relationship_type) && row.person_1_id === focus.id).map((row) => row.person_2_id))
        const childIds = relations.filter((row) => parentTypes.includes(row.relationship_type) && row.person_1_id === partnerId && commonChildren.has(row.person_2_id)).map((row) => row.person_2_id)
        return { id: partnerId, partnerIds: [partnerId], childIds, status: maritalStatusForPair(focus.id, partnerId, sourceGroups, relations) }
      })
      const unionPlans = sourceUnions.length ? sourceUnions : relationshipUnions.length ? relationshipUnions : [{ id: focus.id, partnerIds: [], childIds: relations.filter((row) => parentTypes.includes(row.relationship_type) && row.person_1_id === focus.id).map((row) => row.person_2_id), status: { label: '', caption: '', former: false, separated: false } }]
      const unions = unionPlans.map((union) => ({
        id: union.id,
        status: union.status,
        partners: [...new Set(union.partnerIds)].map((id) => byId.get(id)).filter((person): person is PreviewPerson => Boolean(person)),
        children: [...new Set(union.childIds)].map((id) => byId.get(id)).filter((person): person is PreviewPerson => Boolean(person)),
      }))
      const primaryByPerson = new Map((profileResult.data ?? []).map((row) => [row.family_member_id, row.media_id]))
      const fallbackByPerson = new Map<string, string>()
      for (const row of linkedPhotoResult.data ?? []) {
        const reference = row.family_media_references as unknown as { media_kind: string } | null
        if (reference?.media_kind === 'photo' && !fallbackByPerson.has(row.family_member_id)) fallbackByPerson.set(row.family_member_id, row.media_id)
      }
      const visiblePeople = [...parents, focus, ...unions.flatMap((union) => [...union.partners, ...union.children])]
      const mediaByPerson = new Map(visiblePeople.flatMap((person) => { const id = primaryByPerson.get(person.id) ?? fallbackByPerson.get(person.id); return id ? [[person.id, id] as const] : [] }))
      let photoByPerson: Record<string, string> = {}
      try {
        const ids = [...new Set(mediaByPerson.values())]
        const urls = ids.length ? await createFamilyMediaPreviewUrlMaps(client, membership.family_id, ids) : { originalUrls: {}, thumbnailUrls: {} }
        photoByPerson = Object.fromEntries([...mediaByPerson.entries()].flatMap(([personId, mediaId]) => {
          const url = urls.thumbnailUrls[mediaId] ?? urls.originalUrls[mediaId]
          return url ? [[personId, url]] : []
        }))
      } catch { /* Keep the initials fallback if private preview photos are unavailable. */ }
      const withSourceSex = (person: PreviewPerson): PreviewPerson => ({ ...person, source_sex: sourceSex[person.id] === 'M' || sourceSex[person.id] === 'F' ? sourceSex[person.id] as 'M'|'F' : 'U' })
      if (active) setPreview({ parents: parents.map(withSourceSex), focus: withSourceSex(focus), unions: unions.map((union) => ({ ...union, partners: union.partners.map(withSourceSex), children: union.children.map(withSourceSex) })), photoByPerson })
    })
    return () => { active = false }
  }, [client, membership?.family_id])
  if (!preview) return <div className="tree-preview-empty" role="status">The tree preview will appear when this archive has visible family relationships.</div>
  return <div className="tree-preview-chart" aria-label="Preview of recorded family relationships">
    {preview.parents.length > 0 && <div className="tree-preview-tier tree-preview-parents" aria-label="Recorded parents">{preview.parents.map((person) => <PreviewCard key={person.id} person={person} type="Recorded parent" photo={preview.photoByPerson[person.id]} />)}</div>}
    <div className="tree-preview-family-units">{preview.unions.map((unit, index) => <section className="tree-preview-family-unit" key={`${unit.id}:${index}`} aria-label={`Recorded family group ${index + 1}`}><div className="tree-preview-union" aria-label="Starting person and recorded spouse or partner"><PreviewCard person={preview.focus} type="Starting person" photo={preview.photoByPerson[preview.focus.id]} />{unit.partners.map((person) => <Fragment key={person.id}><span className={`tree-preview-partner-line${unit.status.former || unit.status.separated ? ' is-former' : ''}`} aria-label={unit.status.label ? [unit.status.label, unit.status.caption].filter(Boolean).join(' · ') : 'Recorded spouse or partner'} title={[unit.status.label, unit.status.caption].filter(Boolean).join(' · ')} /><PreviewCard person={person} type={unit.status.label || 'Spouse or partner'} photo={preview.photoByPerson[person.id]} /></Fragment>)}</div>{unit.status.caption && <p className="tree-preview-marital-caption">{unit.status.caption}</p>}{unit.children.length > 0 && <div className="tree-preview-tier tree-preview-children" aria-label="Recorded children">{unit.children.map((person) => <PreviewCard key={person.id} person={person} type="Recorded child" photo={preview.photoByPerson[person.id]} />)}</div>}</section>)}</div>
    <button className="tree-preview-link" onClick={onOpenTree}>Open the full family tree <span>↗</span></button>
  </div>
}

function ArchiveHighlights({ onNavigate }: Props) {
  const { client, membership } = useAuth()
  const [todayEvents, setTodayEvents] = useState<HomeEvent[]>([])
  const [birthday, setBirthday] = useState<{ person: string; date: string } | null>(null)
  useEffect(() => {
    if (!client || !membership?.family_id) return
    let active = true
    void Promise.all([
      client.from('family_events').select('id,title,event_type,event_date,event_date_precision').eq('family_id', membership.family_id),
      client.from('family_members').select('given_names,surname,birth_date,birth_date_precision').eq('family_id', membership.family_id),
    ]).then(([eventResult, personResult]) => {
      if (!active || eventResult.error || personResult.error) return
      const now = new Date()
      const monthDay = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      const events = (eventResult.data ?? []) as HomeEvent[]
      setTodayEvents(events.filter((event) => event.event_date_precision === 'exact' && event.event_date?.slice(5, 10) === monthDay))
      const upcoming = (personResult.data ?? []).flatMap((person) => {
        if (!person.birth_date || person.birth_date_precision !== 'exact') return []
        const [, month, day] = person.birth_date.slice(0, 10).split('-').map(Number)
        if (!month || !day) return []
        let year = now.getFullYear()
        let next = new Date(year, month - 1, day)
        while (next.getMonth() !== month - 1 || next.getDate() !== day) { next = new Date(++year, month - 1, day) }
        if (next < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
          year = now.getFullYear() + 1
          next = new Date(year, month - 1, day)
          while (next.getMonth() !== month - 1 || next.getDate() !== day) next = new Date(++year, month - 1, day)
        }
        const daysAway = Math.round((next.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000)
        return daysAway <= 30 ? [{ person: `${person.given_names} ${person.surname}`.trim() || 'Name not recorded', date: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day))), daysAway }] : []
      }).sort((a, b) => a.daysAway - b.daysAway)
      setBirthday(upcoming[0] ? { person: upcoming[0].person, date: upcoming[0].date } : null)
    })
    return () => { active = false }
  }, [client, membership?.family_id])
  return <section className="today-grid" aria-label="Family archive moments">
    <article className="today-card on-this-day"><div className="today-top"><span className="mini-icon">◷</span><p className="eyebrow">On this day</p></div>{todayEvents.length ? <><h3>{todayEvents[0].title}</h3><p>{todayEvents.length > 1 ? `${todayEvents.length} recorded family events fall on this date.` : todayEvents[0].event_type.replaceAll('_', ' ')}</p></> : <><h3>Today in the archive</h3><p>No family milestone is recorded for today's date.</p></>}<button className="text-button" onClick={() => onNavigate('timeline')}>Explore the timeline <span>→</span></button></article>
    <article className="today-card birthday-card"><div className="today-top"><span className="mini-icon">✳</span><p className="eyebrow">Coming up</p></div><h3>Upcoming birthdays</h3>{birthday ? <div className="birthday-row"><span className="birthday-date">{birthday.date.split(' ')[0]}<br /><small>{birthday.date.split(' ').slice(1).join(' ').slice(0, 3).toLocaleUpperCase()}</small></span><span><strong>{birthday.person}</strong><small>{birthday.date}</small></span></div> : <p className="home-empty-moment">No upcoming birthdays are recorded in the next 30 days.</p>}<button className="text-button" onClick={() => onNavigate('family-events')}>Visit the family calendar <span>→</span></button></article>
  </section>
}

export function Home({ onNavigate, items = features.filter((feature) => feature.id !== 'home'), appearance }: Props & { items?: Feature[]; appearance?: { site_title: string; site_subtitle: string; hero_image_path: string } }) {
  const { client, membership } = useAuth()
  const heroVideoRef = useRef<HTMLVideoElement>(null)
  const [heritageIntroduction, setHeritageIntroduction] = useState('An approved family introduction will appear here when one has been added to the archive.')
  useEffect(() => () => {
    const video = heroVideoRef.current
    if (video) { video.pause(); video.removeAttribute('src'); video.querySelectorAll('source').forEach((source) => source.removeAttribute('src')); video.load() }
  }, [])
  useEffect(() => {
    if (!client || !membership?.family_id) return
    let active = true
    void (async () => {
      const { data } = await client.from('family_history_pages').select('introduction').eq('family_id', membership.family_id).maybeSingle()
      if (!active || !data) return
      if (data.introduction) setHeritageIntroduction(data.introduction)
    })()
    return () => { active = false }
  }, [client, membership?.family_id])
  const selectedHero = { ...heroMedia, src: publicAssetUrl(appearance?.hero_image_path || heroMedia.src) }
  const titleWords = (appearance?.site_title ?? SITE_BRAND_NAME).split(' ')
  const titleFirstLine = titleWords.shift() ?? 'The'
  const titleSecondLine = titleWords.join(' ') || 'Family'
  return <div className="home-page">
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-media">
        {selectedHero.kind === 'video' ? <video ref={heroVideoRef} autoPlay muted loop playsInline preload="none" poster={selectedHero.poster}><source src={selectedHero.src} /></video> : <img src={selectedHero.src} alt={selectedHero.alt} />}
      </div>
      <div className="hero-shade" />
      <div className="hero-panels">
        <div className="hero-content">
          <p className="eyebrow hero-eyebrow"><span /> A living family archive</p>
          <h1 id="hero-title">{titleFirstLine}<br /><em>{titleSecondLine}</em></h1>
          <p className="hero-subtitle">{appearance?.site_subtitle ?? 'Our Story, Through the Generations'}</p>
          <p className="hero-lede">Every family has a story. This is a place to gather the people, places and moments that make ours.</p>
          <button className="primary-button" onClick={() => onNavigate('family-tree')}>Explore our story <span>↗</span></button>
        </div>
        <aside className="hero-history" aria-labelledby="hero-history-title">
          <p className="eyebrow">A home for shared family memories</p>
          <h2 id="hero-history-title">The Todd Family Story</h2>
          <p className="hero-history-subtitle">Stories, photographs and family connections</p>
          <p className="hero-history-introduction">{heritageIntroduction}</p>
          <button className="primary-button" onClick={() => onNavigate('family-history')}>Read Our Family History <span>↗</span></button>
        </aside>
      </div>
      <div className="hero-caption"><span className="caption-rule" /> Scotland, a landscape of many stories</div>
      <span className="hero-index">01 <i /> 08</span>
    </section>

    <section className="tree-preview" aria-labelledby="tree-title">
      <div className="tree-copy"><p className="eyebrow">Roots & branches</p><h2 id="tree-title">People, places<br />and generations.</h2><p>Explore the recorded relationships in the family archive, from the selected starting person through their connected family branches.</p><button className="primary-button" onClick={() => onNavigate('family-tree')}>Visit the family tree <span>↗</span></button></div>
      <GenuineTreePreview onOpenTree={() => onNavigate('family-tree')} />
    </section>

    <section className="welcome-row">
      <div><p className="eyebrow"><span className="eyebrow-mark">✳</span> A place to belong</p><h2>Yesterday's memories.<br /><em>Today's moments.</em><br />Tomorrow's history.</h2></div>
      <div className="welcome-copy"><p>This is a living scrapbook for the stories worth keeping. Find a familiar place, add a memory, or discover something new in the family archive.</p><button className="text-button" onClick={() => onNavigate('family-stories')}>Read a family story <span>→</span></button><div className="woven-mark" aria-hidden="true"><span /><span /><span /><span /></div></div>
    </section>

    <section className="section-block explore-section" aria-labelledby="explore-title">
      <div className="section-heading"><div><p className="eyebrow">Explore the archive</p><h2 id="explore-title">A story in every corner</h2></div><span className="section-count">15 <small>chapters</small></span></div>
      <div className="feature-grid">{items.filter((item) => item.id !== 'home').map((item, index) => <button key={item.id} className={`feature-card feature-card-${index % 5}`} style={{ backgroundImage: `linear-gradient(180deg,rgba(13,32,48,.04) 12%,rgba(13,32,48,.88) 100%),url("${publicAssetUrl(item.image)}")` }} onClick={() => onNavigate(item.id)}>
        <span className="feature-icon" aria-hidden="true">{item.icon}</span><span className="feature-card-copy"><span className="feature-label">{item.label}</span><span className="feature-description">{item.description}</span></span><span className="card-arrow" aria-hidden="true">↗</span>
      </button>)}</div>
    </section>

    <section className="memories-section section-block" aria-labelledby="memories-title">
      <div className="section-heading"><div><p className="eyebrow">Scottish landscapes · sample photography</p><h2 id="memories-title">Places that stay with us</h2></div><button className="text-button" onClick={() => onNavigate('photo-albums')}>View photo albums <span>→</span></button></div>
      <div className="memory-grid">{demoPhotos.slice(0, 3).map((photo, i) => <article className={`memory-card memory-${i}`} key={photo.title}>
        <button className="memory-photo" onClick={() => onNavigate('photo-albums')} aria-label={`Open photo albums: ${photo.title}`}><img src={publicAssetUrl(photo.image)} alt={photo.alt} /><span className="photo-corner" aria-hidden="true" /><span className="memory-overlay"><span>{photo.label}</span><strong>{photo.title}</strong></span><span className="photo-number">0{i + 1}</span></button>
        <p>{photo.detail}</p>
      </article>)}</div>
    </section>

    <ArchiveHighlights onNavigate={onNavigate} />

    <section className="featured-row" aria-label="Featured family memories and stories">
      <article className="featured-memory"><img src={publicAssetUrl(demoPhotos[3].image)} alt={demoPhotos[3].alt} /><div className="featured-memory-label"><span className="eyebrow">Scottish landscape · sample image</span><h3>{demoPhotos[3].title}</h3><p>{demoPhotos[3].detail}</p></div></article>
      <article className="featured-story"><span className="story-quote" aria-hidden="true">“</span><p className="eyebrow">Family stories</p><h3>Stories worth remembering.</h3><p>Browse family accounts and memories shared in the archive.</p><button className="text-button" onClick={() => onNavigate('family-stories')}>Discover family stories <span>→</span></button></article>
    </section>

    <div className="closing-ribbon"><span>✳</span> A family archive, growing one memory at a time <span>✳</span></div>
  </div>
}
