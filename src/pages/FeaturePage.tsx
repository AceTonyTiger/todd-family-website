import { publicAssetUrl } from '../lib/publicAssetUrl'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import { featureById } from '../data/features'
import { createFamilyMediaPreviewUrlMaps } from '../lib/privateMedia'

type Content = { id: string; feature_key: string; title: string; description: string; body: string; event_date: string | null; event_date_text: string | null; event_date_precision: string; place_text: string | null; sensitivity: string; moderation_status: string; created_at: string; family_site_content_people: Array<{family_member_id:string}>; family_site_content_media: Array<{media_id:string}> }
type Media = { id:string; title:string; media_kind:string; object_path:string }
type PersonLink = { id: string; given_names: string; surname: string }
type PhotoLink = { id: string; title: string; url: string }
type TimelineEvent = { id: string; title: string; event_type: string; event_date: string | null; event_date_end: string | null; event_date_text: string | null; event_date_precision: string; place_text: string | null; description: string; family_event_people: Array<{ family_member_id: string }> }
const empty = { title:'', description:'', body:'', event_date:'', event_date_text:'', event_date_precision:'unknown', place_text:'', sensitivity:'general', people:[] as string[], media:[] as string[] }
const featureNames: Record<string,string> = { remembering:'Remembering', 'family-stories':'Family Stories', 'historical-archive':'Historical Archive', 'family-map':'Family Map', 'family-recipes':'Family Recipes', 'family-events':'Family Events', noticeboard:'Noticeboard', 'personal-scrapbooks':'Personal Scrapbooks', timeline:'Timeline' }

export function FeaturePage({ id, onHome }: { id: string; onHome: () => void }) {
  const feature = featureById(id)
  const { client, membership, user } = useAuth()
  const { actualRole, effectiveRole } = useViewAs()
  const admin = actualRole === 'administrator' && effectiveRole === 'administrator'
  const previewingMember = actualRole === 'administrator' && effectiveRole !== 'administrator'
  const [rows,setRows] = useState<Content[]>([])
  const [people,setPeople] = useState<PersonLink[]>([])
  const [media,setMedia] = useState<PhotoLink[]>([])
  const [timelineEvents,setTimelineEvents] = useState<TimelineEvent[]>([])
  const [form,setForm] = useState(empty)
  const [editId,setEditId] = useState('')
  const [formOpen,setFormOpen] = useState(false)
  const [loading,setLoading] = useState(true)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [status,setStatus] = useState('')
  const [peopleQuery,setPeopleQuery]=useState('')
  const [photoQuery,setPhotoQuery]=useState('')
  const bodyRef=useRef<HTMLTextAreaElement>(null)
  const familyId = membership?.family_id
  const load = useCallback(async () => {
    if(!client || !familyId || !feature) { setLoading(false); return }
    setLoading(true); setError('')
    const [contentResult,peopleResult,mediaResult,timelineResult] = await Promise.all([
      client.from('family_site_content').select('id,feature_key,title,description,body,event_date,event_date_text,event_date_precision,place_text,sensitivity,moderation_status,created_at,family_site_content_people(family_member_id),family_site_content_media(media_id)').eq('family_id',familyId).eq('feature_key',id).order('event_date',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false}),
      client.from('family_members').select('id,given_names,surname,moderation_status').eq('family_id',familyId).order('surname').order('given_names'),
      client.from('family_media_references').select('id,title,media_kind,object_path,thumbnail_object_path').eq('family_id',familyId).eq('media_kind','photo').order('created_at',{ascending:false}),
      id === 'timeline' ? client.from('family_events').select('id,title,event_type,event_date,event_date_end,event_date_text,event_date_precision,place_text,description,sensitivity,moderation_status,family_event_people(family_member_id)').eq('family_id',familyId).order('event_date',{ascending:false,nullsFirst:false}) : Promise.resolve({ data: [], error: null }),
    ])
    if(contentResult.error || peopleResult.error || mediaResult.error) { setError('This private section could not be loaded. Check the local database migration and your active membership.'); setLoading(false); return }
    const visiblePeople = (peopleResult.data ?? []).filter((person: any) => !previewingMember || person.moderation_status === 'approved') as PersonLink[]
    const visiblePersonIds = new Set(visiblePeople.map((person) => person.id))
    const content = ((contentResult.data??[]) as unknown as Content[]).filter((row) => !previewingMember || (
      row.moderation_status === 'approved' && row.sensitivity === 'general'
      && !/\d/.test(row.place_text ?? '')
    )).map((row) => previewingMember ? ({
      ...row,
      family_site_content_people: row.family_site_content_people.filter((link) => visiblePersonIds.has(link.family_member_id)),
    }) : row)
    setRows(content); setPeople(visiblePeople)
    setTimelineEvents((timelineResult.data ?? []).filter((event: any) => !previewingMember || (
      event.moderation_status === 'approved' && event.sensitivity === 'general' && !/\d/.test(event.place_text ?? '')
      && event.family_event_people.every((link: { family_member_id: string }) => visiblePersonIds.has(link.family_member_id))
    )).map((event: any) => ({ ...event, family_event_people: event.family_event_people.filter((link: { family_member_id: string }) => visiblePersonIds.has(link.family_member_id)) })) as unknown as TimelineEvent[])
    const photoRows = (mediaResult.data??[]) as Media[]
    try {
      const signed = photoRows.length ? await createFamilyMediaPreviewUrlMaps(client,familyId,photoRows.map(row=>row.id)) : { originalUrls: {}, thumbnailUrls: {} }
      setMedia(photoRows.flatMap(row=>{const url=signed.thumbnailUrls[row.id]??signed.originalUrls[row.id];return url?[{id:row.id,title:row.title,url}]:[]}))
    } catch { setMedia([]) }
    setLoading(false)
  },[client,familyId,id,feature,previewingMember])
  useEffect(()=>{void load()},[load])
  if (!feature) return <section className="feature-page"><p className="eyebrow">A blank page</p><h1>We couldn't find that page.</h1><button className="primary-button" onClick={onHome}>Return home</button></section>
  const reset=()=>{setEditId('');setForm(empty);setFormOpen(false);setError('');setStatus('')}
  const startEdit=(row:Content)=>{setEditId(row.id);setFormOpen(true);setForm({title:row.title,description:row.description,body:row.body,event_date:row.event_date??'',event_date_text:row.event_date_text??'',event_date_precision:row.event_date_precision,place_text:row.place_text??'',sensitivity:row.sensitivity,people:row.family_site_content_people.map(x=>x.family_member_id),media:row.family_site_content_media.map(x=>x.media_id)});window.scrollTo({top:0,behavior:'smooth'})}
  async function save(event:FormEvent){event.preventDefault();if(!client||!familyId||!user||!admin)return;setBusy(true);setError('');setStatus('')
    const record={family_id:familyId,feature_key:id,title:form.title.trim(),description:form.description.trim(),body:form.body.trim(),event_date:form.event_date||null,event_date_text:form.event_date_text.trim()||null,event_date_precision:form.event_date_precision,place_text:form.place_text.trim()||null,sensitivity:form.sensitivity,moderation_status:'approved',updated_by:user.id,created_by:user.id}
    const updateRecord={family_id:familyId,feature_key:id,title:record.title,description:record.description,body:record.body,event_date:record.event_date,event_date_text:record.event_date_text,event_date_precision:record.event_date_precision,place_text:record.place_text,sensitivity:record.sensitivity,moderation_status:'approved',updated_by:user.id};const result=editId?await client.from('family_site_content').update(updateRecord).eq('family_id',familyId).eq('id',editId).select('id').single():await client.from('family_site_content').insert(record).select('id').single()
    if(result.error||!result.data){setError('The content was not saved. Check your administrator access and required fields.');setBusy(false);return}
    const contentId=result.data.id
    const peopleInsert=form.people.length?await client.from('family_site_content_people').upsert(form.people.map(family_member_id=>({family_id:familyId,content_id:contentId,family_member_id})),{onConflict:'content_id,family_member_id',ignoreDuplicates:true}):{error:null}
    const mediaInsert=form.media.length?await client.from('family_site_content_media').upsert(form.media.map(media_id=>({family_id:familyId,content_id:contentId,media_id})),{onConflict:'content_id,media_id',ignoreDuplicates:true}):{error:null}
    if(peopleInsert.error||mediaInsert.error){setError('The main entry saved but one or more new associations failed. Existing links were preserved; reopen it to retry.');setBusy(false);await load();return}
    const keepPeople=form.people.length?await client.from('family_site_content_people').delete().eq('family_id',familyId).eq('content_id',contentId).not('family_member_id','in',`(${form.people.join(',')})`):await client.from('family_site_content_people').delete().eq('family_id',familyId).eq('content_id',contentId)
    const keepMedia=form.media.length?await client.from('family_site_content_media').delete().eq('family_id',familyId).eq('content_id',contentId).not('media_id','in',`(${form.media.join(',')})`):await client.from('family_site_content_media').delete().eq('family_id',familyId).eq('content_id',contentId)
    if(keepPeople.error||keepMedia.error){setError('The entry saved, but an association change needs to be retried.');setBusy(false);await load();return}
    setStatus(editId?'Changes saved.':'Entry added.');reset();setBusy(false);await load()
  }
  async function remove(row:Content){if(!client||!familyId||!admin||!window.confirm(`Delete “${row.title}” and its website associations?`))return;setBusy(true);const {error:e}=await client.from('family_site_content').delete().eq('family_id',familyId).eq('id',row.id);setBusy(false);if(e){setError('The entry could not be deleted.');return}setStatus('Entry deleted.');await load()}
  const nameById=new Map(people.map(p=>[p.id,`${p.given_names} ${p.surname}`.trim()]))
  const mediaById=new Map(media.map(m=>[m.id,m]))
  const visiblePeople=useMemo(()=>people.filter(p=>`${p.given_names} ${p.surname}`.toLocaleLowerCase().includes(peopleQuery.toLocaleLowerCase())),[people,peopleQuery])
  const visiblePhotos=useMemo(()=>media.filter(m=>m.title.toLocaleLowerCase().includes(photoQuery.toLocaleLowerCase())),[media,photoQuery])
  function insertFormatting(text:string){const element=bodyRef.current;if(!element)return;const start=element.selectionStart,end=element.selectionEnd;setForm(current=>({...current,body:`${current.body.slice(0,start)}${text}${current.body.slice(end)}`}));requestAnimationFrame(()=>{element.focus();element.setSelectionRange(start+text.length,start+text.length)})}
  const formatDate=(row:Content)=>row.event_date_text||row.event_date?.slice(0,10)||(row.event_date_precision==='unknown'?'Date unknown':'Date not recorded')
  const formatTimelineDate=(row:TimelineEvent)=>row.event_date_text||row.event_date?.slice(0,10)||(row.event_date_precision==='unknown'?'Date unknown':'Date not recorded')
  return <section className="feature-page feature-content-page">
    <button className="back-link" onClick={onHome}>← Back to the scrapbook</button>
    <div className="feature-page-banner" style={{backgroundImage:`linear-gradient(90deg,rgba(13,32,48,.88),rgba(13,32,48,.18)),url("${publicAssetUrl(feature.image)}")`}}><span className="feature-page-icon">{feature.icon}</span><p className="eyebrow">Family heritage archive</p><h1>{featureNames[id]??feature.label}</h1></div>
    <div className="feature-page-content"><p className="feature-page-lede">{feature.description}</p>
      {id==='timeline'&&<section className="recorded-timeline" aria-labelledby="recorded-timeline-title"><h2 id="recorded-timeline-title">Recorded family events</h2>{timelineEvents.length?<ol>{timelineEvents.map(event=><li key={event.id}><p className="eyebrow">{formatTimelineDate(event)}{event.place_text?` · ${event.place_text}`:''}</p><h3>{event.title}</h3><p>{event.description}</p>{event.family_event_people.length>0&&<small>{event.family_event_people.map(link=>nameById.get(link.family_member_id)).filter(Boolean).join(', ')}</small>}</li>)}</ol>:<p className="feature-content-empty">No recorded family events yet.</p>}</section>}
      {admin&&<section className="site-content-admin"><button type="button" className="admin-primary" onClick={()=>{if(formOpen)reset();else{setFormOpen(true);setEditId('');setForm(empty)}}}>{editId?'Cancel editing':'＋ Add entry'}</button>
        {formOpen?<form className="site-content-form" onSubmit={save}><h2>{editId?'Edit entry':`Add to ${featureNames[id]??feature.label}`}</h2><div className="site-content-fields">
          <label>Title<input required maxLength={180} value={form.title} onChange={e=>setForm({...form,title:e.target.value})}/></label><label>Date<input type="date" value={form.event_date} onChange={e=>setForm({...form,event_date:e.target.value,event_date_precision:e.target.value?'exact':'unknown'})}/></label><label>Date note<input placeholder="Approximate or historical date" value={form.event_date_text} onChange={e=>setForm({...form,event_date_text:e.target.value})}/></label><label>Location<input value={form.place_text} onChange={e=>setForm({...form,place_text:e.target.value})}/></label><label>Privacy<select value={form.sensitivity} onChange={e=>setForm({...form,sensitivity:e.target.value})}><option value="general">Visible to family members</option><option value="sensitive">Administrator only</option><option value="child">Administrator only · child sensitive</option></select></label>
          <label className="site-content-wide">Short description<textarea rows={3} value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/></label>
          <div className="site-content-wide"><label htmlFor="site-content-body">Story or details</label><div className="site-content-toolbar"><button type="button" onClick={()=>insertFormatting('\n## Chapter heading\n')}>Chapter heading</button><button type="button" onClick={()=>insertFormatting('**bold text**')}>Bold</button><button type="button" onClick={()=>insertFormatting('\n\n')}>New paragraph</button></div><textarea id="site-content-body" ref={bodyRef} className="site-content-story-editor" rows={12} value={form.body} onChange={e=>setForm({...form,body:e.target.value})} placeholder="Write the story here. Use blank lines between paragraphs and ## for a heading."/></div>
          <fieldset className="site-content-picker site-content-wide"><legend>Family members</legend><input type="search" value={peopleQuery} onChange={e=>setPeopleQuery(e.target.value)} placeholder="Search names" aria-label="Search family members"/><div className="site-content-people-options">{visiblePeople.map(p=><label key={p.id}><input type="checkbox" checked={form.people.includes(p.id)} onChange={e=>setForm(current=>({...current,people:e.target.checked?[...new Set([...current.people,p.id])]:current.people.filter(id=>id!==p.id)}))}/><span>{p.given_names} {p.surname}</span></label>)}</div><small>{form.people.length} selected</small></fieldset>
          <fieldset className="site-content-picker site-content-wide"><legend>Photographs</legend><input type="search" value={photoQuery} onChange={e=>setPhotoQuery(e.target.value)} placeholder="Search photographs" aria-label="Search photographs"/><div className="site-content-photo-options">{visiblePhotos.map(photo=><label className={form.media.includes(photo.id)?'selected':''} key={photo.id}><input type="checkbox" checked={form.media.includes(photo.id)} onChange={e=>setForm(current=>({...current,media:e.target.checked?[...current.media,photo.id]:current.media.filter(id=>id!==photo.id)}))}/><img src={photo.url} alt="" loading="lazy"/><span>{photo.title}</span></label>)}</div><small>Links existing private library originals; files are not copied.</small></fieldset>
        </div><button className="admin-primary" disabled={busy}>{busy?'Saving…':'Save entry'}</button></form>:null}
      </section>}
      {error&&<p className="admin-error" role="alert">{error}</p>}{status&&<p className="admin-success" role="status">{status}</p>}
      {loading?<p className="feature-content-empty">Loading private entries…</p>:rows.length?<div className="feature-content-list">{rows.map(row=><article className="feature-content-card" key={row.id}><div className="feature-content-copy"><p className="eyebrow">{formatDate(row)}{row.place_text?` · ${row.place_text}`:''}</p><h2>{row.title}</h2>{row.description&&<p className="feature-content-description">{row.description}</p>}{row.body&&<p className="feature-content-body">{row.body}</p>}{row.family_site_content_people.length>0&&<p className="feature-content-tags">Family members: {row.family_site_content_people.map(x=>nameById.get(x.family_member_id)).filter(Boolean).join(', ')}</p>}</div>{row.family_site_content_media.length>0&&<div className="feature-content-photos">{row.family_site_content_media.map(link=>mediaById.get(link.media_id)).filter((item):item is PhotoLink=>Boolean(item)).map(item=><img key={item.id} src={item.url} alt={item.title} loading="lazy"/>)}</div>}{admin&&<div className="feature-content-actions"><button type="button" onClick={()=>startEdit(row)}>Edit</button><button type="button" onClick={()=>void remove(row)} disabled={busy}>Delete</button></div>}</article>)}</div>:<div className="feature-content-empty"><span>✦</span><h2>No entries here yet</h2><p>{admin?'Add the first entry to this section when you are ready.':'Family memories added to this section will appear here.'}</p></div>}
    </div>
  </section>
}
