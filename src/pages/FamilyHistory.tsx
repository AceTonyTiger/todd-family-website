import { publicAssetUrl } from '../lib/publicAssetUrl'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { createFamilyMediaPreviewUrlMaps } from '../lib/privateMedia'

type Person = { id: string; given_names: string; surname: string; maiden_or_previous_names: string[]; alternate_names: string[] }
type Photo = { id: string; title: string; url: string }
type History = {
  introduction: string
  body_markdown: string
  updated_at?: string
  family_history_people: Array<{ family_member_id: string }>
  family_history_media: Array<{ media_id: string }>
}

const defaultIntroduction = 'An introduction to the family history will appear here when an administrator adds one.'
const personName = (person: Person) => `${person.given_names} ${person.surname}`.trim()

function HistoryText({ text, onPerson }: { text: string; onPerson: (id: string) => void }) {
  const lines = text.split(/\r?\n/)
  const blocks: Array<{ kind: 'h2' | 'h3' | 'p'; text: string }> = []
  let paragraph: string[] = []
  const flush = () => {
    if (!paragraph.length) return
    blocks.push({ kind: 'p', text: paragraph.join(' ') })
    paragraph = []
  }
  for (const line of lines) {
    const value = line.trim()
    if (!value) { flush(); continue }
    if (value.startsWith('### ')) { flush(); blocks.push({ kind: 'h3', text: value.slice(4) }) }
    else if (value.startsWith('## ')) { flush(); blocks.push({ kind: 'h2', text: value.slice(3) }) }
    else if (value.startsWith('# ')) { flush(); blocks.push({ kind: 'h2', text: value.slice(2) }) }
    else paragraph.push(value)
  }
  flush()
  const inline = (value: string, key: string) => value.split(/(\[[^\]]+\]\(person:[0-9a-f-]{36}\)|\*\*[^*]+\*\*)/gi).map((part, index) => {
    const match = part.match(/^\[([^\]]+)\]\(person:([0-9a-f-]{36})\)$/i)
    if (match) return <button className="history-inline-profile" type="button" key={`${key}:${index}`} onClick={() => onPerson(match[2])}>{match[1]}</button>
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={`${key}:${index}`}>{part.slice(2, -2)}</strong>
    return part
  })
  return <div className="history-prose">{blocks.map((block, index) => block.kind === 'p'
    ? <p key={index}>{inline(block.text, `p${index}`)}</p>
    : block.kind === 'h3'
      ? <h3 key={index}>{inline(block.text, `h${index}`)}</h3>
      : <h2 key={index}>{inline(block.text, `h${index}`)}</h2>)}</div>
}

export function FamilyHistory({ onHome, onPersonSelect, editorOnly = false }: { onHome?: () => void; onPersonSelect: (id: string) => void; editorOnly?: boolean }) {
  const { client, membership, user } = useAuth()
  const { actualRole, effectiveRole } = useViewAs()
  const familyId = membership?.family_id
  const admin = actualRole === 'administrator' && effectiveRole === 'administrator'
  const [record, setRecord] = useState<History | null>(null)
  const [introduction, setIntroduction] = useState(defaultIntroduction)
  const [body, setBody] = useState('')
  const [people, setPeople] = useState<Person[]>([])
  const [photos, setPhotos] = useState<Photo[]>([])
  const [selectedPeople, setSelectedPeople] = useState<string[]>([])
  const [selectedPhotos, setSelectedPhotos] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const textRef = useRef<HTMLTextAreaElement>(null)

  const load = useCallback(async () => {
    if (!client || !familyId) { setLoading(false); return false }
    if (!admin && !editorOnly) {
      setRecord(null)
      setLoading(false)
      setError('Family History remains available to administrators only.')
      return false
    }
    setLoading(true)
    setError('')
    try {
      // These link tables reference families directly, not family_history_pages.
      // Querying them as embedded children of the page makes PostgREST return 400.
      const [historyResult, peopleLinkResult, mediaLinkResult, peopleResult] = await Promise.all([
        client.from('family_history_pages').select('introduction,body_markdown,updated_at').eq('family_id', familyId).maybeSingle(),
        client.from('family_history_people').select('family_member_id').eq('family_id', familyId),
        client.from('family_history_media').select('media_id').eq('family_id', familyId),
        client.from('family_members').select('id,given_names,surname,maiden_or_previous_names,alternate_names').eq('family_id', familyId).order('surname').order('given_names'),
      ])
      if (historyResult.error || peopleLinkResult.error || mediaLinkResult.error || peopleResult.error) {
        setError('Family History could not be loaded from the private archive. Your editor text has been kept; check the local Supabase connection and try again.')
        setLoading(false)
        return false
      }
      const page = historyResult.data
      const history: History | null = page ? {
        introduction: page.introduction,
        body_markdown: page.body_markdown,
        updated_at: page.updated_at,
        family_history_people: peopleLinkResult.data ?? [],
        family_history_media: mediaLinkResult.data ?? [],
      } : null
      const memberRows = (peopleResult.data ?? []) as Person[]
      const linkedPhotoIds = history?.family_history_media.map((link) => link.media_id) ?? []
      const mediaResult = editorOnly
        ? await client.from('family_media_references').select('id,title,media_kind,thumbnail_object_path').eq('family_id', familyId).eq('media_kind', 'photo').order('created_at', { ascending: false })
        : linkedPhotoIds.length
          ? await client.from('family_media_references').select('id,title,media_kind,thumbnail_object_path').eq('family_id', familyId).eq('media_kind', 'photo').in('id', linkedPhotoIds)
          : { data: [], error: null }
      if (mediaResult.error) {
        setError('Family History could not be loaded from the private archive. Your editor text has been kept; check the local Supabase connection and try again.')
        setLoading(false)
        return false
      }
      const photoRows = (mediaResult.data ?? []) as Array<{ id: string; title: string }>
      setRecord(history)
      setIntroduction(history?.introduction ?? defaultIntroduction)
      setBody(history?.body_markdown ?? '')
      setPeople(memberRows)
      setSelectedPeople(history?.family_history_people.map((link) => link.family_member_id) ?? [])
      try {
        const urls = photoRows.length ? await createFamilyMediaPreviewUrlMaps(client, familyId, photoRows.map((photo) => photo.id)) : { originalUrls: {}, thumbnailUrls: {} }
        const signedPhotos = photoRows.flatMap((photo) => {
          const url = urls.thumbnailUrls[photo.id] ?? urls.originalUrls[photo.id]
          return url ? [{ id: photo.id, title: photo.title, url }] : []
        })
        setPhotos(signedPhotos)
        setSelectedPhotos(history?.family_history_media.map((link) => link.media_id).filter((id) => Boolean(urls.thumbnailUrls[id] ?? urls.originalUrls[id])) ?? [])
      } catch {
        setPhotos([])
        setSelectedPhotos(history?.family_history_media.map((link) => link.media_id) ?? [])
      }
      setLoading(false)
      return true
    } catch {
      setError('Family History could not be loaded from the private archive. Your editor text has been kept; check the local Supabase connection and try again.')
      setLoading(false)
      return false
    }
  }, [client, familyId, editorOnly, admin])

  useEffect(() => { void load() }, [load])
  const nameById = useMemo(() => new Map(people.map((person) => [person.id, personName(person)])), [people])
  const photoById = useMemo(() => new Map(photos.map((photo) => [photo.id, photo])), [photos])
  const visiblePeople = people.filter((person) => `${personName(person)} ${(person.maiden_or_previous_names ?? []).join(' ')} ${(person.alternate_names ?? []).join(' ')}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))

  function insert(text: string) {
    const element = textRef.current
    if (!element) return
    const start = element.selectionStart
    const end = element.selectionEnd
    setBody((current) => `${current.slice(0, start)}${text}${current.slice(end)}`)
    requestAnimationFrame(() => { element.focus(); element.setSelectionRange(start + text.length, start + text.length) })
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!client || !familyId || !user || !admin || busy) return
    setBusy(true)
    setError('')
    setMessage('')
    const savedIntroduction = introduction
    const savedBody = body
    try {
      const { data: savedPage, error: pageError } = await client.from('family_history_pages').upsert({
        family_id: familyId,
        introduction: savedIntroduction,
        body_markdown: savedBody,
        updated_by: user.id,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'family_id' }).select('introduction,body_markdown,updated_at').single()
      if (pageError || !savedPage) {
        setError('Family history was not saved. Your text is still in the editor. Check your administrator membership and the local Family History migration.')
        setBusy(false)
        return
      }

      const peopleLinks = selectedPeople.length
        ? await client.from('family_history_people').upsert(selectedPeople.map((family_member_id) => ({ family_id: familyId, family_member_id })), { onConflict: 'family_id,family_member_id', ignoreDuplicates: true })
        : { error: null }
      const mediaLinks = selectedPhotos.length
        ? await client.from('family_history_media').upsert(selectedPhotos.map((media_id) => ({ family_id: familyId, media_id })), { onConflict: 'family_id,media_id', ignoreDuplicates: true })
        : { error: null }
      if (peopleLinks.error || mediaLinks.error) {
        setError('The history text was saved, but a profile or photograph link was not. Your editor text is still here; correct the selections and save again.')
        setBusy(false)
        return
      }

      const removePeople = selectedPeople.length
        ? await client.from('family_history_people').delete().eq('family_id', familyId).not('family_member_id', 'in', `(${selectedPeople.join(',')})`)
        : await client.from('family_history_people').delete().eq('family_id', familyId)
      const removePhotos = selectedPhotos.length
        ? await client.from('family_history_media').delete().eq('family_id', familyId).not('media_id', 'in', `(${selectedPhotos.join(',')})`)
        : await client.from('family_history_media').delete().eq('family_id', familyId)
      if (removePeople.error || removePhotos.error) {
        setError('The history text was saved, but one or more removed links could not be updated. Your editor text is still here.')
        setBusy(false)
        return
      }

      const [verifyPage, verifyPeople, verifyPhotos] = await Promise.all([
        client.from('family_history_pages').select('introduction,body_markdown,updated_at').eq('family_id', familyId).single(),
        client.from('family_history_people').select('family_member_id').eq('family_id', familyId),
        client.from('family_history_media').select('media_id').eq('family_id', familyId),
      ])
      const sameIds = (actual: string[], expected: string[]) => actual.length === expected.length && [...actual].sort().every((id, index) => id === [...expected].sort()[index])
      if (verifyPage.error || verifyPeople.error || verifyPhotos.error || verifyPage.data.introduction !== savedIntroduction || verifyPage.data.body_markdown !== savedBody || !sameIds((verifyPeople.data ?? []).map((row) => row.family_member_id), selectedPeople) || !sameIds((verifyPhotos.data ?? []).map((row) => row.media_id), selectedPhotos)) {
        setError('The save request completed, but the stored history could not be verified. Your text remains in the editor; please retry.')
        setBusy(false)
        return
      }

      setRecord({
        introduction: verifyPage.data.introduction,
        body_markdown: verifyPage.data.body_markdown,
        updated_at: verifyPage.data.updated_at,
        family_history_people: (verifyPeople.data ?? []).map((row) => ({ family_member_id: row.family_member_id })),
        family_history_media: (verifyPhotos.data ?? []).map((row) => ({ media_id: row.media_id })),
      })
      setMessage('Family history saved and verified.')
    } catch {
      setError('Family history could not be saved. Your text is still in the editor; check the local connection and try again.')
    }
    setBusy(false)
  }

  if (editorOnly && !admin) return <p className="admin-error" role="alert">Administrator access is required to edit the family history.</p>
  if (loading) return <section className={editorOnly ? 'history-editor' : 'family-history-page'}><p className="private-loading">Loading the private family history…</p></section>

  if (editorOnly) return <section className="family-history-editor">
    <p className="admin-hint">This dedicated history is stored separately from Family Stories. Use Markdown chapter headings (<code>## Chapter title</code>) and blank lines between paragraphs. Your draft stays in the editor if a save fails.</p>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {message && <p className="admin-success" role="status">{message}</p>}
    <form onSubmit={save} className="history-edit-form">
      <label>Homepage introduction<textarea rows={4} value={introduction} onChange={(event) => { setIntroduction(event.target.value); setMessage('') }} /></label>
      <label>Complete family history
        <div className="history-editor-toolbar">
          <button type="button" onClick={() => insert('\n## Chapter heading\n')}>＋ Chapter heading</button>
          <button type="button" onClick={() => insert('**bold text**')}>Bold</button>
          <button type="button" onClick={() => { const person = people.find((item) => selectedPeople.includes(item.id)); if (person) insert(`[${personName(person)}](person:${person.id})`); else setError('Select a family member first to insert a profile link.') }}>Insert selected profile link</button>
        </div>
        <textarea ref={textRef} className="history-story-editor" rows={22} value={body} onChange={(event) => { setBody(event.target.value); setMessage('') }} placeholder={'## Chapter One\n\nPaste or write the prepared family history here. Separate paragraphs with a blank line.'} />
      </label>
      <fieldset><legend>Family profiles linked from this history</legend><input className="history-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search names, maiden names or alternative names"/><div className="history-people-picker">{visiblePeople.map((person) => <label key={person.id}><input type="checkbox" checked={selectedPeople.includes(person.id)} onChange={(event) => setSelectedPeople((current) => event.target.checked ? [...new Set([...current, person.id])] : current.filter((id) => id !== person.id))}/><span>{personName(person)}{person.maiden_or_previous_names?.length ? ` · ${person.maiden_or_previous_names.join(', ')}` : ''}</span></label>)}</div></fieldset>
      <fieldset><legend>Historical photographs</legend><p className="admin-hint">Selected photographs remain in private storage. Removing a selection only unlinks it from this history.</p><div className="history-photo-picker">{photos.map((photo) => <label className={selectedPhotos.includes(photo.id) ? 'selected' : ''} key={photo.id}><input type="checkbox" checked={selectedPhotos.includes(photo.id)} onChange={(event) => setSelectedPhotos((current) => event.target.checked ? [...current, photo.id] : current.filter((id) => id !== photo.id))}/><img src={photo.url} alt="" loading="lazy" decoding="async"/><span>{photo.title}</span></label>)}</div>{!photos.length && <p className="admin-empty">No private photographs are available to link yet.</p>}</fieldset>
      <button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : 'Save family history'}</button>
    </form>
  </section>

  return <section className="family-history-page"><button className="back-link" onClick={onHome}>← Back to the scrapbook</button>
    <header className="history-hero"><img src={publicAssetUrl("/images/highlands-dawn.jpg")} alt="Illustrative Scottish landscape at dawn"/><div className="history-hero-shade"/><div className="history-hero-copy"><p className="eyebrow">Family history and shared memories</p><h1>Our Family Story</h1><p>Stories, photographs and family connections</p></div></header>
    <article className="history-reading"><p className="history-introduction">{record?.introduction || defaultIntroduction}</p>{record?.body_markdown ? <HistoryText text={record.body_markdown} onPerson={onPersonSelect}/> : <p className="history-not-yet">The full family history will appear here when it has been added in Administration → Family History.</p>}
      {record?.family_history_people.length ? <section className="history-profiles"><h2>People in this history</h2><div>{record.family_history_people.map((link) => nameById.get(link.family_member_id) ? <button key={link.family_member_id} type="button" onClick={() => onPersonSelect(link.family_member_id)}>{nameById.get(link.family_member_id)}</button> : null)}</div></section> : null}
      {record?.family_history_media.length ? <section className="history-gallery"><h2>Photographs from the archive</h2><div>{record.family_history_media.map((link) => photoById.get(link.media_id)).filter((photo): photo is Photo => Boolean(photo)).map((photo) => <figure key={photo.id}><img src={photo.url} alt={photo.title} loading="lazy" decoding="async"/><figcaption>{photo.title}</figcaption></figure>)}</div></section> : null}
    </article>
  </section>
}
