import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { buildFamilyRecordIssues, type ReviewEvent, type ReviewIssue, type ReviewPerson, type ReviewRelation } from '../lib/familyRecordReview'
import { createFamilyMediaPreviewUrlMaps } from '../lib/privateMedia'

type Decision = { issue_key: string; resolution: string; resolution_note: string; reviewed_at: string }
type ReviewCandidate = { id: string; given_names: string; surname: string; birth_date: string | null }
type ReviewPhoto = { family_member_id: string; media_id: string }
type GedcomIdentityReview = { id: string; import_id: string; original_xref: string; raw_record: { given_names?: string; surname?: string; birth_date_text?: string | null; birth_date?: string | null }; duplicate_candidate_member_ids: string[]; family_imports?: { source_filename: string; created_at: string } }

export function FamilyRecordReview({ onReviewPerson }: { onReviewPerson?: (id: string) => void }) {
  const { client, membership, user } = useAuth()
  const { actualRole, effectiveRole } = useViewAs()
  const administratorView = actualRole === 'administrator' && effectiveRole === 'administrator'
  const [issues, setIssues] = useState<ReviewIssue[]>([])
  const [people, setPeople] = useState<ReviewPerson[]>([])
  const [relationships, setRelationships] = useState<ReviewRelation[]>([])
  const [events, setEvents] = useState<ReviewEvent[]>([])
  const [relationshipEdits, setRelationshipEdits] = useState<Record<string, string>>({})
  const [eventEdits, setEventEdits] = useState<Record<string, { event_date: string; event_date_end: string; event_date_text: string; event_date_precision: string }>>({})
  const [decisions, setDecisions] = useState<Record<string, Decision>>({})
  const [gedcomIdentityReviews, setGedcomIdentityReviews] = useState<GedcomIdentityReview[]>([])
  const [gedcomCandidates, setGedcomCandidates] = useState<Record<string, Array<{ id: string; given_names: string; surname: string; birth_date: string | null }>>>({})
  const [profilePhotos, setProfilePhotos] = useState<Record<string,string>>({})
  const [eventSources, setEventSources] = useState<Record<string,string[]>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [busyKey, setBusyKey] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [showResolved, setShowResolved] = useState(false)
  const [anchorPersonId, setAnchorPersonId] = useState('')
  const [disconnectedIds, setDisconnectedIds] = useState<string[]>([])
  const [linkDrafts, setLinkDrafts] = useState<Record<string, { targetId: string; relation: string; note: string }>>({})

  const load = useCallback(async () => {
    if (!client || !membership?.family_id || !administratorView) { setLoading(false); return }
    setLoading(true); setError('')
    const familyId = membership.family_id
    const [personResult, relationResult, eventResult, eventPersonResult, decisionResult, gedcomReviewResult, profileMediaResult, citationResult, sourceIdentityResult] = await Promise.all([
      client.from('family_members').select('id,given_names,surname,maiden_or_previous_names,alternate_names,birth_date,birth_date_end,birth_date_text,birth_date_precision,death_date,death_date_end,death_date_text,death_date_precision,family_branches').eq('family_id', familyId),
      client.from('family_relationships').select('id,person_1_id,person_2_id,relationship_type').eq('family_id', familyId),
      client.from('family_events').select('id,event_type,title,description,event_date,event_date_end,event_date_text,event_date_precision,place_text,sensitivity,moderation_status').eq('family_id', familyId),
      client.from('family_event_people').select('event_id,family_member_id,role').eq('family_id', familyId),
      client.from('family_record_review_decisions').select('issue_key,resolution,resolution_note,reviewed_at').eq('family_id', familyId),
      client.from('family_import_records').select('id,import_id,original_xref,raw_record,duplicate_candidate_member_ids,family_imports!inner(source_filename,created_at,status)').eq('family_id', familyId).eq('record_type', 'INDI').eq('validation_state', 'duplicate').is('mapped_entity_id', null).eq('family_imports.status', 'committed').eq('family_imports.source_filename','Todd family tree.ged').order('created_at', { ascending: false }),
      client.from('family_member_profile_media').select('family_member_id,media_id,family_media_references!inner(thumbnail_object_path)').eq('family_id', familyId),
      client.from('family_source_citations').select('event_id,citation_detail,family_sources(title)').eq('family_id',familyId).not('event_id','is',null),
      client.from('family_import_records').select('mapped_entity_id,family_imports!inner(status,source_filename)').eq('family_id',familyId).eq('record_type','INDI').not('mapped_entity_id','is',null).eq('family_imports.status','committed').eq('family_imports.source_filename','Todd family tree.ged'),
    ])
    if (personResult.error || relationResult.error || eventResult.error || eventPersonResult.error || decisionResult.error || gedcomReviewResult.error || sourceIdentityResult.error) {
      setError('Family Record Review could not read all private archive records. Check that the local review migration is applied and your administrator session is active.')
      setLoading(false); return
    }
    const links = new Map<string, Array<{ family_member_id: string; role: string }>>()
    for (const row of eventPersonResult.data ?? []) links.set(row.event_id, [...(links.get(row.event_id) ?? []), { family_member_id: row.family_member_id, role: row.role }])
    const events = (eventResult.data ?? []).map((event) => ({ ...event, family_event_people: links.get(event.id) ?? [] })) as ReviewEvent[]
    const nextRelationships = (relationResult.data ?? []) as ReviewRelation[]
    const sourceManagedIds = new Set((sourceIdentityResult.data ?? []).map((row) => row.mapped_entity_id).filter((id): id is string => Boolean(id)))
    const nextPeople = (personResult.data ?? []).map((person) => ({ ...person, sourceManaged: sourceManagedIds.has(person.id) })) as ReviewPerson[]
    setPeople(nextPeople)
    setAnchorPersonId((current) => current || nextPeople[0]?.id || '')
    const photoRows = profileMediaResult.data ?? []
    try {
      const photoMap = new Map((photoRows as ReviewPhoto[]).map(row=>[row.family_member_id,row.media_id]))
      const signed = photoMap.size ? await createFamilyMediaPreviewUrlMaps(client,familyId,[...photoMap.values()]) : { originalUrls: {}, thumbnailUrls: {} }
      setProfilePhotos(Object.fromEntries([...photoMap].flatMap(([personId,mediaId])=>{const url=signed.thumbnailUrls[mediaId]??signed.originalUrls[mediaId];return url?[[personId,url]]:[]})))
    } catch { setProfilePhotos({}) }
    const citationRows = citationResult.data ?? []
    const sources: Record<string,string[]> = {}
    for(const citation of citationRows as any[]) sources[citation.event_id]=[...(sources[citation.event_id]??[]),[citation.family_sources?.title,citation.citation_detail].filter(Boolean).join(' · ')]
    setEventSources(sources)
    setEvents(events); setRelationships(nextRelationships)
    setRelationshipEdits(Object.fromEntries(nextRelationships.map((relation) => [relation.id, relation.relationship_type])))
    setEventEdits(Object.fromEntries(events.map((event) => [event.id, { event_date: event.event_date ?? '', event_date_end: event.event_date_end ?? '', event_date_text: event.event_date_text ?? '', event_date_precision: event.event_date_precision }])))
    setIssues(buildFamilyRecordIssues(nextPeople, nextRelationships, events))
    const saved: Record<string, Decision> = Object.fromEntries((decisionResult.data ?? []).map((decision) => [decision.issue_key, decision as Decision]))
    setDecisions(saved)
    const importReviews = (gedcomReviewResult.data ?? []) as unknown as GedcomIdentityReview[]
    setGedcomIdentityReviews(importReviews)
    const candidateIds = [...new Set(importReviews.flatMap((row) => row.duplicate_candidate_member_ids ?? []))]
    if (candidateIds.length) {
      const candidates = await client.from('family_members').select('id,given_names,surname,birth_date').eq('family_id', familyId).in('id', candidateIds)
      if (candidates.error) { setError('GEDCOM identity candidates could not be loaded.'); setLoading(false); return }
      const candidateById = new Map<string, ReviewCandidate>((candidates.data ?? []).map((row) => [row.id, row as ReviewCandidate]))
      setGedcomCandidates(Object.fromEntries(importReviews.map((row) => [row.id, row.duplicate_candidate_member_ids.map((id) => candidateById.get(id)).filter((candidate): candidate is ReviewCandidate => Boolean(candidate))])))
    } else setGedcomCandidates({})
    setNotes((current) => Object.fromEntries(Object.entries(saved).map(([key, value]) => [key, current[key] ?? value.resolution_note])))
    setLoading(false)
  }, [client, membership?.family_id, administratorView])

  useEffect(() => { void load() }, [load])

  const pending = useMemo(() => issues.filter((issue) => !decisions[issue.key]), [issues, decisions])
  const visible = showResolved ? issues : pending
  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])
  const connectedIds = useMemo(() => {
    if (!anchorPersonId) return new Set<string>()
    const seen = new Set([anchorPersonId]), pendingIds = [anchorPersonId]
    while (pendingIds.length) {
      const id = pendingIds.shift()!
      for (const relation of relationships) {
        if (!relation.person_1_id) continue
        const other = relation.person_1_id === id ? relation.person_2_id : relation.person_2_id === id ? relation.person_1_id : null
        if (other && !seen.has(other)) { seen.add(other); pendingIds.push(other) }
      }
    }
    return seen
  }, [anchorPersonId, relationships])

  const loadDisconnected = useCallback(async (anchorId: string) => {
    if (!client || !membership?.family_id || !administratorView || !anchorId) { setDisconnectedIds([]); return }
    const { data, error: listError } = await client.rpc('admin_list_disconnected_family_records', { p_family_id: membership.family_id, p_anchor_person_id: anchorId })
    if (listError) { setError('Disconnected records are unavailable. Check that the local administrator review migration is applied.'); setDisconnectedIds([]); return }
    setDisconnectedIds(((data ?? []) as Array<{ id: string }>).map((row) => row.id))
  }, [client, membership?.family_id, administratorView])

  useEffect(() => { void loadDisconnected(anchorPersonId) }, [loadDisconnected, anchorPersonId, relationships])

  async function linkDisconnected(personId: string) {
    if (!client || !membership?.family_id || !administratorView) return
    const draft = linkDrafts[personId]
    if (!anchorPersonId || !draft?.targetId || !connectedIds.has(draft.targetId) || !disconnectedIds.includes(personId)) return
    const relationType = draft.relation === 'child' ? 'parent' : draft.relation
    const disconnectedIsPerson1 = draft.relation !== 'child'
    setBusyKey(`link:${personId}`); setError(''); setStatus('')
    const { error: linkError } = await client.rpc('admin_link_disconnected_family_record', {
      p_family_id: membership.family_id,
      p_anchor_person_id: anchorPersonId,
      p_disconnected_person_id: personId,
      p_connected_person_id: draft.targetId,
      p_relationship_type: relationType,
      p_disconnected_is_person_1: disconnectedIsPerson1,
      p_review_note: draft.note.trim(),
    })
    setBusyKey('')
    if (linkError) { setError(linkError.message || 'The family link could not be saved. Check that this is still a disconnected record and the selected target is connected.'); return }
    setStatus('Relationship recorded. No family record was removed or merged.')
    await load()
  }

  async function writeDecision(issue: ReviewIssue, noteOverride?: string) {
    if (!client || !membership?.family_id || !user) return 'Review session unavailable.'
    const resolution = issue.type === 'duplicate_profile' ? 'keep_separate' : issue.type === 'conflicting_date' ? 'date_verified' : issue.type === 'conflicting_relationship' ? 'relationship_verified' : 'reviewed_manually'
    const { error: saveError } = await client.from('family_record_review_decisions').upsert({
      family_id: membership.family_id, issue_key: issue.key, issue_type: issue.type, entity_ids: issue.entityIds,
      resolution, resolution_note: noteOverride ?? notes[issue.key]?.trim() ?? '', reviewed_by: user.id, reviewed_at: new Date().toISOString(),
    }, { onConflict: 'family_id,issue_key' })
    return saveError ? 'This review decision could not be saved.' : ''
  }

  async function saveDecision(issue: ReviewIssue) {
    setBusyKey(issue.key); setError(''); setStatus('')
    const decisionError = await writeDecision(issue)
    setBusyKey('')
    if (decisionError) { setError(decisionError); return }
    setStatus('Review decision recorded. Original family records remain unchanged.')
    await load()
  }

  async function updateEventDate(issue: ReviewIssue, eventId: string) {
    if (!client || !membership?.family_id) return
    const edit = eventEdits[eventId]
    const event = events.find((row) => row.id === eventId)
    if (!edit || !event) return
    if (!window.confirm('Save the date you entered for this event? The original value will be replaced in the local record.')) return
    setBusyKey(eventId); setError(''); setStatus('')
    const { error: updateError } = await client.from('family_events').update({
      event_date: edit.event_date || null, event_date_end: edit.event_date_end || null,
      event_date_text: edit.event_date_text.trim() || null, event_date_precision: edit.event_date_precision,
    }).eq('family_id', membership.family_id).eq('id', eventId)
    setBusyKey('')
    if (updateError) { setError('The event date was not changed. Check the date range and administrator permissions.'); return }
    const updatedEvents = events.map((row) => row.id === eventId ? { ...row, ...edit, event_date: edit.event_date || null, event_date_end: edit.event_date_end || null, event_date_text: edit.event_date_text || null } : row)
    const remains = buildFamilyRecordIssues(people, relationships, updatedEvents).some((candidate) => candidate.key === issue.key)
    setEvents(updatedEvents)
    if (!remains) { const decisionError = await writeDecision(issue); if (decisionError) { setError('The event date was updated, but its review decision could not be recorded. Add a note and retry.'); await load(); return } }
    setStatus(remains ? 'Event date updated. Other date evidence still conflicts and remains in the review list.' : 'Verified event date saved and the conflict resolved.')
    await load()
  }

  async function updateRelationshipType(issue: ReviewIssue, relationshipId: string) {
    if (!client || !membership?.family_id) return
    const nextType = relationshipEdits[relationshipId]
    const current = relationships.find((row) => row.id === relationshipId)
    if (!current || !nextType || current.relationship_type === nextType) return
    if (!window.confirm(`Change this relationship from “${current.relationship_type.replaceAll('_', ' ')}” to “${nextType.replaceAll('_', ' ')}”? The existing relationship record and its citations will be retained.`)) return
    setBusyKey(relationshipId); setError(''); setStatus('')
    const { error: updateError } = await client.from('family_relationships').update({ relationship_type: nextType }).eq('family_id', membership.family_id).eq('id', relationshipId)
    setBusyKey('')
    if (updateError) { setError('The relationship type was not changed. Check the record constraints and administrator permissions.'); return }
    const updatedRelationships = relationships.map((row) => row.id === relationshipId ? { ...row, relationship_type: nextType } : row)
    const remains = buildFamilyRecordIssues(people, updatedRelationships, events).some((candidate) => candidate.key === issue.key)
    setRelationships(updatedRelationships)
    if (!remains) { const decisionError = await writeDecision(issue); if (decisionError) { setError('The relationship was updated, but its review decision could not be recorded. Add a note and retry.'); await load(); return } }
    setStatus(remains ? 'Relationship type updated. Other relationship evidence still conflicts and remains in the review list.' : 'Verified relationship type saved and the conflict resolved.')
    await load()
  }

  async function mergeEvents(issue: ReviewIssue) {
    if (!client || !membership?.family_id || !user || !issue.mergeable || (issue.eventIds?.length ?? 0) < 2) return
    if (!window.confirm('Merge these equivalent events? This keeps the first event, transfers all citations and media links, and removes only the duplicate event row.')) return
    const [keepId, duplicateId] = [...issue.eventIds!].sort()
    setBusyKey(issue.key); setError(''); setStatus('')
    const { error: mergeError } = await client.rpc('merge_equivalent_family_events', { p_family_id: membership.family_id, p_keep_event_id: keepId, p_duplicate_event_id: duplicateId, p_actor_user_id: user.id })
    setBusyKey('')
    if (mergeError) { setError(mergeError.message || 'The events were not merged because the database found conflicting details.'); return }
    setStatus('Equivalent events consolidated; all source citations and distinct media links were retained.')
    await load()
  }

  if (!administratorView) return null

  return <section className="record-review" aria-label="Family Record Review">
    <div className="record-review-heading"><div><p className="admin-hint">Review candidates are suggestions only. Similar names or differing dates are never merged or overwritten automatically. GEDCOM identity questions do not block the rest of a sync.</p><strong>{pending.length + gedcomIdentityReviews.length} issues need review</strong></div><div><button type="button" className="admin-quiet-action" onClick={() => void load()} disabled={loading}>Refresh review</button><label className="record-review-toggle"><input type="checkbox" checked={showResolved} onChange={(event) => setShowResolved(event.target.checked)} /> Show reviewed items</label></div></div>
    {error && <p role="alert" className="admin-error">{error}</p>}{status && <p role="status" className="admin-success">{status}</p>}
    <section className="record-review-list" aria-label="Disconnected family records">
      <h3>Disconnected Records</h3>
      <p className="admin-hint">Review people with no recorded relationship path to the selected family anchor. Open a profile to edit its details, or add a documented relationship to connect it. Existing people and relationships are preserved.</p>
      <label className="disconnected-anchor">Family connection anchor<select value={anchorPersonId} onChange={(event) => setAnchorPersonId(event.target.value)}><option value="">Choose a family member…</option>{people.map((person) => <option key={person.id} value={person.id}>{reviewPersonName(person)}{person.birth_date ? ` · ${person.birth_date.slice(0,4)}` : ''}</option>)}</select></label>
      {loading ? <p className="admin-empty">Loading disconnected records…</p> : !anchorPersonId ? <p className="admin-empty">No family profiles are available for review.</p> : disconnectedIds.length === 0 ? <p className="admin-empty">No disconnected records were found for this anchor.</p> : <div className="record-review-list">{disconnectedIds.map((personId) => {
        const person = peopleById.get(personId)
        if (!person) return null
        const draft = linkDrafts[personId] ?? { targetId: [...connectedIds].find((id) => id !== personId) ?? '', relation: 'parent', note: '' }
        const canLink = Boolean(draft.targetId && connectedIds.has(draft.targetId) && draft.targetId !== personId)
        return <article className="record-review-card disconnected-record-card" key={personId}>
          <div className="record-review-person">{profilePhotos[personId] ? <img src={profilePhotos[personId]} alt="" loading="lazy" /> : <span aria-hidden="true">{`${person.given_names?.[0] ?? ''}${person.surname?.[0] ?? ''}`.toUpperCase() || '?'}</span>}<div><strong>{reviewPersonName(person)}</strong><small>Born {reviewDate(person.birth_date ?? null, person.birth_date_text ?? null, person.birth_date_precision ?? 'unknown')}</small><small>Not connected to {reviewPersonName(peopleById.get(anchorPersonId))}</small></div></div>
          <div className="record-review-profile-actions"><button type="button" className="admin-quiet-action" onClick={() => onReviewPerson?.(personId)}>Open profile to edit</button></div>
          <div className="disconnected-link-editor"><label>Connect to<select value={draft.targetId} onChange={(event) => setLinkDrafts((current) => ({ ...current, [personId]: { ...draft, targetId: event.target.value } }))}><option value="">Choose a connected person…</option>{people.filter((candidate) => connectedIds.has(candidate.id) && candidate.id !== personId).map((candidate) => <option key={candidate.id} value={candidate.id}>{reviewPersonName(candidate)}</option>)}</select></label><label>Recorded relationship<select value={draft.relation} onChange={(event) => setLinkDrafts((current) => ({ ...current, [personId]: { ...draft, relation: event.target.value } }))}><option value="parent">This person is the parent</option><option value="child">This person is the child</option><option value="spouse">Spouse</option><option value="partner">Partner</option><option value="sibling">Sibling</option><option value="step_parent">This person is the step-parent</option><option value="adoptive_parent">This person is the adoptive parent</option><option value="guardian">This person is the guardian</option><option value="other">Other</option></select></label><label>Source note (optional)<input value={draft.note} onChange={(event) => setLinkDrafts((current) => ({ ...current, [personId]: { ...draft, note: event.target.value } }))} placeholder="Evidence checked" /></label><button type="button" className="admin-primary" onClick={() => void linkDisconnected(personId)} disabled={!canLink || Boolean(busyKey)}>{busyKey === `link:${personId}` ? 'Saving link…' : 'Record relationship'}</button></div>
        </article>
      })}</div>}
    </section>
    {!loading && gedcomIdentityReviews.length > 0 && <section className="record-review-list" aria-label="GEDCOM identity matches"><h3>GEDCOM identity matches · sync completed</h3><p className="admin-hint">These Todd source records could not be tied to an existing profile with enough certainty. No duplicate profile was created for them; other safe changes were synchronized.</p>{gedcomIdentityReviews.map((row) => { const candidateRows = gedcomCandidates[row.id] ?? []; return <article className="record-review-card" key={row.id}><div className="record-review-card-title"><span>GEDCOM identity</span><h3>{`${row.raw_record.given_names ?? ''} ${row.raw_record.surname ?? ''}`.trim() || 'Unnamed source individual'}</h3><small>{row.family_imports?.source_filename} · {row.original_xref}</small></div><p>Source: Todd family tree.ged</p><p>Birth date in source: {row.raw_record.birth_date_text ?? row.raw_record.birth_date ?? 'not recorded'} · {candidateRows.length ? `${candidateRows.length} possible existing ${candidateRows.length === 1 ? 'profile' : 'profiles'}` : 'no safe existing profile match'}</p>{candidateRows.length > 0 && <ul>{candidateRows.map((candidate) => <li key={candidate.id}><button type="button" className="archive-edit-link" onClick={() => onReviewPerson?.(candidate.id)}>Open {`${candidate.given_names} ${candidate.surname}`.trim()}{candidate.birth_date ? ` · ${candidate.birth_date}` : ''}</button></li>)}</ul>}</article> })}</section>}
    {loading ? <p className="admin-empty">Reviewing profiles, relationships and life events…</p> : !visible.length ? <div className="admin-empty"><strong>{issues.length ? 'No unresolved candidates.' : 'No review candidates found.'}</strong><p>Equivalent events are checked using their event details, dates, linked people and normalized locations.</p></div> : <div className="record-review-list">{visible.map((issue) => {
      const decision = decisions[issue.key]
      const people = issue.personIds ?? (issue.personId ? [issue.personId] : [])
      return <article className={`record-review-card${decision ? ' is-reviewed' : ''}`} key={issue.key}>
        {people.map((personId) => { const person=peopleById.get(personId); if(!person)return null; const birth=reviewDate(person.birth_date??null,person.birth_date_text??null,person.birth_date_precision??'unknown'); const death=reviewDate(person.death_date??null,person.death_date_text??null,person.death_date_precision??'unknown'); return <div className="record-review-person" key={`person:${personId}`}>{profilePhotos[personId]?<img src={profilePhotos[personId]} alt="" loading="lazy"/>:<span aria-hidden="true">{`${person.given_names?.[0]??''}${person.surname?.[0]??''}`.toUpperCase()||'?'}</span>}<div><strong>{reviewPersonName(person)}</strong><small>Born {birth}{death!=='Date not recorded'?` · Died ${death}`:''}</small><small>Unified Todd family archive</small></div></div> })}
        <div className="record-review-card-title"><span>{issue.type.replaceAll('_', ' ')}</span><h3>{issue.title}</h3>{decision && <small>Reviewed {new Date(decision.reviewed_at).toLocaleDateString()} · {decision.resolution.replaceAll('_', ' ')}</small>}</div>
        <ul>{issue.details.map((detail, index) => <li key={`${issue.key}:${index}`}>{detail}</li>)}</ul>
        {people.length > 0 && onReviewPerson && <div className="record-review-profile-actions">{people.map((personId) => <button type="button" className="admin-quiet-action" key={personId} onClick={() => onReviewPerson(personId)}>Open profile</button>)}</div>}
        {issue.type === 'duplicate_profile' && <p className="admin-hint">Compare the profiles and their relationships, dates, citations and photographs. Use “Keep separate” if identity is uncertain; this review never merges profiles.</p>}
        {issue.type === 'conflicting_date' && <><p className="admin-hint">Select an existing recorded date when one is supported by the source. Unknown dates remain unknown; no date is filled in automatically.</p>{issue.eventIds?.map((eventId) => {
          const event = events.find((row) => row.id === eventId); const edit = eventEdits[eventId]
          if (!event || !edit) return null
          const person=issue.personId?peopleById.get(issue.personId):undefined
          const choices:Array<{label:string;date:string;text:string;precision:string;end:string}> = []
          if(person){const isBirth=event.event_type.toLocaleLowerCase()==='birth';const date=isBirth?person.birth_date??'':person.death_date??'';const text=isBirth?person.birth_date_text??'':person.death_date_text??'';const precision=isBirth?person.birth_date_precision??'unknown':person.death_date_precision??'unknown';if(date||text)choices.push({label:`Profile: ${reviewDate(date||null,text||null,precision)}`,date,text,precision,end:''})}
          for(const candidate of events){if(candidate.id===eventId||candidate.event_type!==event.event_type||!candidate.family_event_people.some(link=>link.family_member_id===issue.personId)||(!candidate.event_date&&!candidate.event_date_text))continue;choices.push({label:`${candidate.title}: ${reviewDate(candidate.event_date,candidate.event_date_text,candidate.event_date_precision)}${candidate.place_text?` · ${candidate.place_text}`:''}`,date:candidate.event_date??'',text:candidate.event_date_text??'',precision:candidate.event_date_precision,end:candidate.event_date_end??''})}
          return <fieldset className="record-review-editor" key={eventId}><legend>{readableEvent(event.title||event.event_type)} · {event.place_text || 'location not recorded'}{eventSources[event.id]?.length?` · Source: ${eventSources[event.id].join('; ')}`:''}</legend>{choices.length>0&&<label>Use an existing date<select defaultValue="" onChange={(change)=>{if(!change.target.value)return;const chosen=choices[Number(change.target.value)];setEventEdits(current=>({...current,[eventId]:{event_date:chosen.date,event_date_end:chosen.end,event_date_text:chosen.text,event_date_precision:chosen.precision}}))}}><option value="">Choose a recorded date…</option>{choices.map((choice,index)=><option key={`${eventId}:date:${index}`} value={index}>{choice.label}</option>)}</select></label>}<div><label>Start date<input type="date" value={edit.event_date} onChange={(change) => setEventEdits((current) => ({ ...current, [eventId]: { ...current[eventId], event_date: change.target.value } }))} /></label><label>End date<input type="date" value={edit.event_date_end} onChange={(change) => setEventEdits((current) => ({ ...current, [eventId]: { ...current[eventId], event_date_end: change.target.value } }))} /></label><label>Date precision<select value={edit.event_date_precision} onChange={(change) => setEventEdits((current) => ({ ...current, [eventId]: { ...current[eventId], event_date_precision: change.target.value } }))}>{['unknown','exact','approximate','before','after','between','year','month'].map((precision) => <option key={precision} value={precision}>{precision}</option>)}</select></label><label>Date as recorded<input value={edit.event_date_text} onChange={(change) => setEventEdits((current) => ({ ...current, [eventId]: { ...current[eventId], event_date_text: change.target.value } }))} placeholder="e.g. About 1900" /></label></div><button type="button" className="admin-quiet-action" onClick={() => void updateEventDate(issue,eventId)} disabled={Boolean(busyKey)}>{busyKey === eventId ? 'Saving…' : 'Save verified event date'}</button></fieldset>
        })}</>}
        {issue.type === 'duplicate_event' && <p className="admin-hint">{issue.mergeable ? 'The event fields, linked people and normalized place match. The merge action keeps every source citation.' : 'These records differ in details and cannot be safely merged. Review them manually and retain conflicting evidence.'}</p>}
        {issue.type === 'conflicting_relationship' && <><p className="admin-hint">Review each recorded relationship and its evidence. Choose a corrected type only when the source supports it; the same relationship record and its citations are retained.</p><div className="record-review-relations">{issue.relationshipIds?.map((relationshipId) => {
          const relation = relationships.find((row) => row.id === relationshipId); if (!relation) return null
          const from = relation.person_1_id ? reviewPersonName(peopleById.get(relation.person_1_id)) : 'Unknown parent'; const to = reviewPersonName(peopleById.get(relation.person_2_id))
          return <div key={relationshipId}><span>{from} → {to}</span><label>Recorded relationship<select value={relationshipEdits[relationshipId] ?? relation.relationship_type} onChange={(change) => setRelationshipEdits((current) => ({ ...current, [relationshipId]: change.target.value }))}>{['parent','spouse','partner','step_parent','adoptive_parent','guardian','sibling','other'].map((type) => <option key={type} value={type}>{type.replaceAll('_',' ')}</option>)}</select></label><button type="button" className="admin-quiet-action" onClick={() => void updateRelationshipType(issue,relationshipId)} disabled={Boolean(busyKey) || relationshipEdits[relationshipId] === relation.relationship_type}>{busyKey === relationshipId ? 'Saving…' : 'Save verified relationship'}</button></div>
        })}</div></>}
        <label className="record-review-note">Administrator review note<textarea rows={2} value={notes[issue.key] ?? decision?.resolution_note ?? ''} onChange={(event) => setNotes((current) => ({ ...current, [issue.key]: event.target.value }))} placeholder="Record the source checked or why the records remain separate." /></label>
        <div className="record-review-actions">
          {issue.type === 'duplicate_event' && issue.mergeable && !decision && <button type="button" className="admin-primary" onClick={() => void mergeEvents(issue)} disabled={Boolean(busyKey)}>{busyKey === issue.key ? 'Merging…' : 'Keep first and merge duplicate'}</button>}
          {!decision && <button type="button" className="admin-quiet-action" onClick={() => void saveDecision(issue)} disabled={Boolean(busyKey)}>{busyKey === issue.key ? 'Saving…' : issue.type === 'duplicate_profile' ? 'Keep profiles separate' : 'Record review decision'}</button>}
        </div>
      </article>
    })}</div>}
  </section>
}

function reviewPersonName(person: ReviewPerson | undefined) {
  return person ? `${person.given_names} ${person.surname}`.trim() || 'Name not recorded' : 'Person record unavailable'
}

function reviewDate(date:string|null,text:string|null,precision:string){if(text)return text;if(!date)return 'Date not recorded';if(precision==='year')return date.slice(0,4);const parts=date.slice(0,10).split('-').map(Number);if(parts.length!==3||parts.some(Number.isNaN))return date;const formatted=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(parts[0],parts[1]-1,parts[2])));return precision==='approximate'?`c. ${formatted}`:formatted}
function readableEvent(value:string){const codes:Record<string,string>={BIRT:'Birth',BIRTH:'Birth',DEAT:'Death',DEATH:'Death',MARR:'Marriage',MARRIAGE:'Marriage',BAPM:'Baptism',BAPT:'Baptism',CHR:'Christening',BURI:'Burial',CREM:'Cremation'};const key=value.trim().toUpperCase();return codes[key]??value.replaceAll('_',' ').replace(/\b\p{L}/gu,c=>c.toLocaleUpperCase())}
