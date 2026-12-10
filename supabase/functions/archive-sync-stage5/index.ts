import { createClient } from 'npm:@supabase/supabase-js@2'
import { getPrivilegedApiKey, jsonResponse } from '../_shared/security.ts'
import { buildArchiveSyncPreview, canonicalJson, compareSourceFields, nonDestructiveSourceUpdates } from '../_shared/archive-sync-plan.mjs'

const FAMILY='1180ac22-d2be-47ae-9e23-912b2202a84b'
const LOCAL_FAMILY='95ab67bf-b90a-4ab2-942f-7e3bcd21249b'
const PROJECT='todd-family-website-local'
const MAX_BODY=25*1024*1024
const XREF=/^@[^@\s]{1,64}@$/.source
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HASH=/^[0-9a-f]{64}$/

function allowedOrigin(origin:string|null){return !origin||origin==='http://127.0.0.1:5173'||origin==='http://localhost:5173'}
function cors(origin:string|null):HeadersInit{return origin?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'content-type,x-archive-sync-credential,apikey','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Max-Age':'600','Vary':'Origin'}:{'Vary':'Origin'}}
function reply(body:unknown,status:number,headers:HeadersInit){return jsonResponse(body,status,headers)}
async function sha(value:string){const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));return [...bytes].map(x=>x.toString(16).padStart(2,'0')).join('')}
function equal(a:string,b:string){if(!/^[0-9a-f]{64}$/.test(a)||!/^[0-9a-f]{64}$/.test(b))return false;let x=0;for(let i=0;i<64;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0}
function fail(message:string):never{throw new Error(message)}

async function bodyJson(req:Request){const length=Number(req.headers.get('content-length')??0);if(length>MAX_BODY)fail('Request body exceeds the 5 MiB limit.');const text=await req.text();if(new TextEncoder().encode(text).length>MAX_BODY)fail('Request body exceeds the 5 MiB limit.');try{return JSON.parse(text)}catch{fail('Invalid request JSON.')}}

function mapArray(input:unknown,field:string){if(!Array.isArray(input))fail(`Invalid ${field}.`);return input}
async function readAllRows(queryFactory:()=>any,orderBy:string|string[]='id',label='archive table'){
 const rows:any[]=[];const pageSize=1000
 for(let offset=0;;offset+=pageSize){let query=queryFactory();for(const column of (Array.isArray(orderBy)?orderBy:[orderBy]))query=query.order(column,{ascending:true});const page=await query.range(offset,offset+pageSize-1);if(page.error||!Array.isArray(page.data)){const code=String(page.error?.code??'DB_ERROR').replace(/[^A-Z0-9_]/gi,'').slice(0,24);const message=String(page.error?.message??'query failed').replace(/postgres(?:ql)?:\/\/[^\s]+/gi,'[redacted connection]').replace(/[\r\n\t]/g,' ').slice(0,180);fail(`Hosted ${label} query failed (${code}): ${message}`)}rows.push(...page.data);if(page.data.length<pageSize)break}
 return rows
}
function personImportDate(value:string){const months:any={JAN:'01',FEB:'02',MAR:'03',APR:'04',MAY:'05',JUN:'06',JUL:'07',AUG:'08',SEP:'09',OCT:'10',NOV:'11',DEC:'12'};const raw=(value??'').trim();if(!raw)return{date:null,date_end:null,date_text:null,date_precision:'unknown'};if(/^\d{4}-\d{2}-\d{2}$/.test(raw))return{date:raw,date_end:null,date_text:raw,date_precision:'exact'};const range=raw.match(/^(?:BET|FROM)\s+(.+?)\s+(?:AND|TO)\s+(.+)$/i);if(range){const first=personImportDate(range[1]),last=personImportDate(range[2]);return{date:first.date,date_end:last.date,date_text:raw,date_precision:'between'}}const qualifier=raw.match(/^(ABT|CAL|EST|BEF|AFT|BEF\.|AFT\.)\s+(.+)$/i);if(qualifier)return{date:null,date_end:null,date_text:raw,date_precision:/ABT|CAL|EST/i.test(qualifier[1])?'approximate':qualifier[1].toUpperCase().startsWith('BEF')?'before':'after'};const full=raw.match(/^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/i);if(full&&months[full[2].toUpperCase()])return{date:`${full[3]}-${months[full[2].toUpperCase()]}-${full[1].padStart(2,'0')}`,date_end:null,date_text:raw,date_precision:'exact'};const month=raw.match(/^([A-Z]{3})\s+(\d{4})$/i);if(month&&months[month[1].toUpperCase()])return{date:`${month[2]}-${months[month[1].toUpperCase()]}-01`,date_end:null,date_text:raw,date_precision:'month'};if(/^\d{4}$/.test(raw))return{date:`${raw}-01-01`,date_end:null,date_text:raw,date_precision:'year'};return{date:null,date_end:null,date_text:raw,date_precision:'unknown'}}
function personImportRecord(p:any){return{given_names:p.givenNames??p.given_names??'',surname:p.surname??'',previous_names:p.maidenNames??p.maiden_or_previous_names??p.previous_names??[],alternate_names:p.alternateNames??p.alternate_names??[],biography:(p.notes??[]).join('\n\n')||p.biography||'',sex:p.sex??null,occupation:p.occupation??null,...Object.fromEntries(Object.entries(personImportDate(p.birth?.rawDate??p.birth_date_text??p.birth_date??'')).map(([k,v])=>[`birth_${k}`,v])),...Object.fromEntries(Object.entries(personImportDate(p.death?.rawDate??p.death_date_text??p.death_date??'')).map(([k,v])=>[`death_${k}`,v])),sources:p.sources??[],families_as_child:p.familyAsChild??[],families_as_spouse:p.familiesAsSpouse??[],events:(p.events??[]).map((e:any)=>({type:e.type,title:e.title,description:e.description??'',place:e.place??'',sources:e.sources??[],...personImportDate(e.rawDate??'')}))}}
function sourceRecord(r:any,people:any[],families:any[]){if(r.type==='INDI')return personImportRecord(people.find(p=>p.xref===r.xref));if(r.type==='FAM'){const f=families.find(x=>x.xref===r.xref);const marriage=f.marriage?{...personImportDate(f.marriage.rawDate),place:f.marriage.place??''}:null;return{spouses:f.spouses,children:f.children,marriage,sources:(r.raw?.children??[]).filter((x:any)=>x.tag==='SOUR').map((x:any)=>x.value)}}return r.raw}
function canonical(v:any):string{return canonicalJson(v)}
function normalizeStoredDate(value:any){if(value?.rawDate!==undefined)return personImportDate(value.rawDate);return{date:value?.date??null,date_end:value?.date_end??null,date_text:value?.date_text??null,date_precision:value?.date_precision??value?.precision??'unknown'}}
function normalizeStoredEvents(events:any[]){return(events??[]).map(e=>({type:e.type,title:e.title,description:e.description??'',place:e.place??'',sources:e.sources??[],...normalizeStoredDate(e)}))}
function normalizeStoredMarriage(value:any){return value?{...normalizeStoredDate(value),place:value.place??''}:null}

async function getMediaCatalog(db:any,actor:string,hashLegacy=true){
 const result=await db.rpc('get_family_media_sync_catalog',{p_family_id:FAMILY,p_actor_user_id:actor})
 if(result.error||!result.data)fail('Hosted media catalog could not be read safely.')
 const catalog=result.data
 // Older story-photo rows predate checksum metadata. Hash their private
 // originals on the server so the desktop can detect byte-identical files.
 for(const photo of catalog.story_photos??[]){
  if(!hashLegacy)continue
  if(photo.checksum_sha256)continue
  const object=await db.storage.from('family-stories-private').download(photo.object_path)
  if(object.error||!object.data)fail('A published story original could not be verified for duplicate detection.')
  const digest=await crypto.subtle.digest('SHA-256',await object.data.arrayBuffer())
  photo.checksum_sha256=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('')
 }
 return catalog
}

export async function archiveSyncStage5Handler(req:Request):Promise<Response>{
 const origin=req.headers.get('origin');if(!allowedOrigin(origin))return new Response('Origin is not allowed',{status:403})
 const headers=cors(origin);if(req.method==='OPTIONS')return new Response('ok',{headers});if(req.method!=='POST')return reply({error:'POST required.'},405,headers)
 const supplied=req.headers.get('x-archive-sync-credential')??'';const configured=Deno.env.get('ARCHIVE_SYNC_CREDENTIAL_SHA256')??''
 if(!supplied||supplied.length>256||!equal(await sha(supplied),configured.toLowerCase()))return reply({error:'Archive sync credential is invalid or revoked.'},401,headers)
 const url=Deno.env.get('SUPABASE_URL');const dbHost=url?new URL(url).hostname:'';const localTestKey=Deno.env.get('ARCHIVE_SYNC_TEST_MODE')==='true'&&['127.0.0.1','localhost','kong'].includes(dbHost)?Deno.env.get('ARCHIVE_SYNC_TEST_SECRET_KEY'):null;const key=getPrivilegedApiKey()??localTestKey;if(!url||!key)return reply({error:'Server configuration incomplete.'},500,headers)
 const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})
 try{
  const body=await bodyJson(req);const action=body?.action
  if(!['get_mappings','get_media_context','preview_gedcom','apply_gedcom','repair_source_baseline','prepare_media','finalize_media','link_profile_photo','record_run','storage_usage','media_catalog','media_download_urls'].includes(action))return reply({error:'Operation is not supported.'},400,headers)
  const family=await db.from('families').select('id,slug').eq('id',FAMILY).single();if(family.error||family.data?.slug!=='todd-family')fail('Hosted archive identity could not be verified.')
  const needsGedcom=['get_mappings','preview_gedcom','apply_gedcom','repair_source_baseline'].includes(action)
  const localFamily=body.local_family_id??LOCAL_FAMILY
  if(needsGedcom&&localFamily!==LOCAL_FAMILY)fail('Local family ID is not the verified archive.')
  const mappingRows=needsGedcom?await readAllRows(()=>db.from('family_archive_sync_mappings').select('gedcom_xref,local_person_id,hosted_person_id').eq('source_project',PROJECT).eq('source_family_id',LOCAL_FAMILY).eq('hosted_family_id',FAMILY),'gedcom_xref'):[]
  if(needsGedcom&&(mappingRows.some((r:any)=>!new RegExp(`^${XREF}$`).test(r.gedcom_xref)||!UUID.test(r.hosted_person_id??''))
    ||new Set(mappingRows.map((r:any)=>r.gedcom_xref)).size!==mappingRows.length))fail('Verified GEDCOM identity mappings contain duplicate or invalid identities.')
  const byXref=new Map(mappingRows.map((r:any)=>[r.gedcom_xref,r]))
  if(action==='get_mappings')return reply({status:'mapped',count:mappingRows.length,mappings:mappingRows},200,headers)
  if(action==='get_media_context'){
   const [events,locations]=await Promise.all([readAllRows(()=>db.from('family_events').select('id,event_type,title,event_date,event_date_text').eq('family_id',FAMILY),'id','family events'),readAllRows(()=>db.from('family_locations').select('id,label').eq('family_id',FAMILY),'id','family locations')])
   return reply({status:'context',events,locations},200,headers)
  }
  const administrators=await db.from('family_memberships').select('user_id').eq('family_id',FAMILY).eq('role','administrator').eq('status','active').order('created_at',{ascending:true}).limit(1)
  if(administrators.error||!administrators.data?.[0]?.user_id)fail('Active hosted administrator membership is required.')
  const actor=administrators.data[0].user_id

  if(action==='media_catalog'){
   const catalog=await getMediaCatalog(db,actor)
   return reply({status:'catalog',...catalog},200,headers)
  }
  if(action==='media_download_urls'){
   const requests=mapArray(body.items,'download list');if(!requests.length||requests.length>100)fail('Media download batch must contain between 1 and 100 items.')
   const catalog=await getMediaCatalog(db,actor,false),result=[]
   for(const request of requests){
    if(!UUID.test(request.media_id??'')||!['archive','story'].includes(request.source_kind)||!['original','thumbnail'].includes(request.variant??'original'))fail('Media download request is invalid.')
    const list=request.source_kind==='archive'?catalog.archive_media:catalog.story_photos
    const item=(list??[]).find((x:any)=>x.id===request.media_id)
    if(!item)fail('The requested media is not in the authorized hosted archive catalog.')
    const variant=request.variant??'original';if(variant==='thumbnail'&&request.source_kind!=='archive')fail('Story thumbnail download is not available through this request.')
    const bucket=request.source_kind==='archive'?item.bucket_id:'family-stories-private',objectPath=variant==='thumbnail'?item.thumbnail_object_path:item.object_path
    if(!['family-archive-private','family-noticeboard-private','family-stories-private'].includes(bucket)||typeof objectPath!=='string')fail('The requested original is not in an approved private media bucket.')
    const signed=await db.storage.from(bucket).createSignedUrl(objectPath,120)
    if(signed.error||!signed.data?.signedUrl)fail('A short-lived private download link could not be created.')
    result.push({media_id:item.id,source_kind:request.source_kind,variant,url:signed.data.signedUrl,bytes:variant==='original'?item.file_size_bytes??null:null,checksum_sha256:variant==='original'?item.checksum_sha256??null:null})
   }
   return reply({status:'signed',items:result},200,headers)
  }

  if(action==='repair_source_baseline'){
   if(typeof body.source_sha256!=='string'||!HASH.test(body.source_sha256))fail('GEDCOM baseline repair request is invalid.')
   const file=body.gedcom
   if(typeof file!=='object'||!Array.isArray(file.records)||!Array.isArray(file.people)||!Array.isArray(file.families)||file.errors?.length)fail('GEDCOM baseline repair payload is incomplete.')
   const normalized=file.records.map((record:any)=>({record_type:record.type,original_xref:record.xref,raw_record:sourceRecord(record,file.people,file.families)}))
   const result=await db.rpc('repair_archive_sync_source_baseline',{p_source_sha256:body.source_sha256,p_records:normalized,p_actor_user_id:actor})
   if(result.error)fail('GEDCOM source comparison baseline could not be repaired safely.')
   return reply({status:'complete',records_updated:result.data?.records_updated??0},200,headers)
  }

  if(action==='preview_gedcom'||action==='apply_gedcom'){
   const file=body.gedcom
   if(typeof file!=='object'||!Array.isArray(file.records)||!Array.isArray(file.people)||!Array.isArray(file.families))fail('GEDCOM payload is incomplete.')
   if(!HASH.test(body.source_sha256??''))fail('GEDCOM checksum is invalid.')
   if(body.source_project!==PROJECT)fail('GEDCOM source project is not approved.')
   if(file.errors?.length)fail('GEDCOM parse errors must be resolved before preview.')
   const incomingXrefs=file.people.map((p:any)=>p.xref)
   if(incomingXrefs.some((x:any)=>typeof x!=='string'||!new RegExp(`^${XREF}$`).test(x))||new Set(incomingXrefs).size!==incomingXrefs.length)fail('GEDCOM identities contain invalid or duplicate XREFs.')
   const previous=await db.from('family_imports').select('id,file_sha256').eq('family_id',FAMILY).eq('source_filename','Todd family tree.ged').eq('status','committed').eq('summary->>source_authoritative','true').order('created_at',{ascending:false}).limit(1).maybeSingle()
   if(previous.error||!previous.data)fail('Previous authoritative GEDCOM revision could not be found.')
   const [oldRows,profiles,relationships,events,eventPeople,locations,sources]=await Promise.all([
    readAllRows(()=>db.from('family_import_records').select('record_type,original_xref,raw_record,mapped_entity_id').eq('family_id',FAMILY).eq('import_id',previous.data.id),'id','GEDCOM import records'),
    readAllRows(()=>db.from('family_members').select('id,given_names,surname,maiden_or_previous_names,alternate_names,biography,birth_date,birth_date_end,birth_date_text,birth_date_precision,death_date,death_date_end,death_date_text,death_date_precision').eq('family_id',FAMILY),'id','family profiles'),
    readAllRows(()=>db.from('family_relationships').select('person_1_id,person_2_id,relationship_type,moderation_status').eq('family_id',FAMILY).eq('moderation_status','approved'),'id','family relationships'),
    readAllRows(()=>db.from('family_events').select('id,event_type,title,description,event_date,event_date_end,event_date_text,event_date_precision,place_text').eq('family_id',FAMILY),'id','family events'),
    readAllRows(()=>db.from('family_event_people').select('event_id,family_member_id,role').eq('family_id',FAMILY),['event_id','family_member_id'],'event-person links'),
    readAllRows(()=>db.from('family_locations').select('id,label,place_text').eq('family_id',FAMILY),'id','family locations'),
    readAllRows(()=>db.from('family_sources').select('id,title,citation,repository').eq('family_id',FAMILY),'id','family sources'),
   ])
   const approvedDistinctXrefs=Array.isArray(body.approved_distinct_xrefs)?body.approved_distinct_xrefs:[]
   if(approvedDistinctXrefs.some((xref:string)=>!incomingXrefs.includes(xref)))fail('A reviewed identity is not present in this GEDCOM revision.')
   const preview=buildArchiveSyncPreview({sourceProject:PROJECT,sourceFamilyId:LOCAL_FAMILY,people:file.people,families:file.families,records:file.records,mappings:mappingRows,priorRecords:oldRows,hostedProfiles:profiles,hostedRelationships:relationships,hostedEvents:events,hostedLocations:locations,hostedSources:sources,approvedDistinctXrefs})
   if(action==='preview_gedcom')return reply({status:preview.status,preview:{...preview,identity_map:undefined,source_sha256:body.source_sha256,source_people:file.people.length,source_families:file.families.length,relationships_expected:preview.source_relationships_expected}},200,headers)
   if(preview.errors?.length||preview.potential_duplicate_or_conflicting_identities)fail('GEDCOM identity or validation review is still required; no family data was changed.')

   const byXref=new Map(mappingRows.map((row:any)=>[row.gedcom_xref,row]))
   const identityMap=preview.identity_map??{}
   const profileValues=(person:any)=>{
    const values=personImportRecord(person)
    return {given_names:values.given_names??'',surname:values.surname??'',maiden_or_previous_names:values.previous_names??[],alternate_names:values.alternate_names??[],biography:values.biography??'',birth_date:values.birth_date??null,birth_date_end:values.birth_date_end??null,birth_date_text:values.birth_date_text??null,birth_date_precision:values.birth_date_precision??'unknown',death_date:values.death_date??null,death_date_end:values.death_date_end??null,death_date_text:values.death_date_text??null,death_date_precision:values.death_date_precision??'unknown'}
   }
   const oldByXref=new Map(oldRows.filter((row:any)=>row.record_type==='INDI').map((row:any)=>[row.original_xref,row]))
   const oldByHostedId=new Map(oldRows.filter((row:any)=>row.record_type==='INDI'&&row.mapped_entity_id).map((row:any)=>[row.mapped_entity_id,row]))
   const currentById=new Map(profiles.map((row:any)=>[row.id,row]))
   const newPeople=file.people.map((person:any)=>{
    const hostedId=identityMap[person.xref]
    return {xref:person.xref,local_person_id:byXref.get(person.xref)?.local_person_id??null,is_new:!currentById.has(hostedId),values:profileValues(person)}
   })
   const profileUpdates=[]
   for(const person of file.people){
    const hostedId=identityMap[person.xref],current=currentById.get(hostedId)
    if(!current)continue
    const prior=oldByXref.get(person.xref)??oldByHostedId.get(hostedId)
    if(!prior?.raw_record)continue
    const oldValues=profileValues(prior.raw_record),nextValues=profileValues(person)
    const compared=compareSourceFields(current,oldValues,nextValues)
    const safeUpdates=nonDestructiveSourceUpdates(compared,oldValues,nextValues)
    if(Object.keys(safeUpdates).length)profileUpdates.push({member_id:hostedId,old_values:oldValues,next_values:safeUpdates})
   }
   const relationshipRows=new Map()
   const addRelation=(type,a,b)=>{if(!a||!b||a===b)return;const pair=type==='spouse'?[a,b].sort():[a,b];relationshipRows.set(`${type}:${pair.join(':')}`,{relationship_type:type,person_1_id:pair[0],person_2_id:pair[1]})}
   const eventRows:any[]=[]
   const eventTypeFor=(value:string)=>({BIRT:'birth',BAPM:'birth',CHR:'birth',DEAT:'death',BURI:'death',CREM:'death',MARR:'marriage',DIV:'divorce',DIVF:'divorce',SEPR:'partnership',RESI:'residence',EDUC:'education',OCCU:'occupation',MIL:'military_service',MIGR:'migration',EMIG:'migration',IMMI:'migration',NATU:'migration',EVEN:'other'} as any)[String(value??'').toUpperCase()]??String(value??'other').toLowerCase()
   const eventUpdates:any[]=[]
   const eventPeopleById=new Map<string,string[]>();for(const link of eventPeople)eventPeopleById.set(link.event_id,[...(eventPeopleById.get(link.event_id)??[]),link.family_member_id])
   const currentEventValues=(event:any)=>({event_type:event.event_type,title:event.title,description:event.description??'',event_date:event.event_date??null,event_date_end:event.event_date_end??null,event_date_text:event.event_date_text??null,event_date_precision:event.event_date_precision??'unknown',place_text:event.place_text??''})
   const sourceEventValues=(event:any)=>{const date=event.rawDate!==undefined?personImportDate(event.rawDate??''):{date:event.date??null,date_end:event.date_end??null,date_text:event.date_text??null,date_precision:event.date_precision??'unknown'};return{event_type:eventTypeFor(event.type),title:event.title&&event.title!==event.type?event.title:({birth:'Birth',death:'Death',marriage:'Marriage'} as any)[eventTypeFor(event.type)]??event.type,description:event.description??'',event_date:date.date,event_date_end:date.date_end,event_date_text:date.date_text,event_date_precision:date.date_precision,place_text:event.place??event.place_text??''}}
   const addPersonEvent=(person:any,event:any)=>{
    const xref=person.xref,profileId=identityMap[xref]
    const values=sourceEventValues(event),prior=oldByXref.get(xref)??oldByHostedId.get(profileId)
    eventRows.push({...values,person_1_id:profileId,person_2_id:null,sources:event.sources??[]})
    const oldEvent=(prior?.raw_record?.events??[]).find((candidate:any)=>eventTypeFor(candidate.type)===values.event_type&&String(candidate.title??'')===String(event.title??'')&&String(candidate.place??'')===String(event.place??''))
    if(!oldEvent)return
    const oldValues=sourceEventValues(oldEvent),memberEventIds=(eventPeopleById.get(profileId)??[])
    const candidates=events.filter((candidate:any)=>memberEventIds.includes(candidate.id)&&candidate.event_type===values.event_type&&(candidate.title===oldValues.title||candidate.title===values.title))
    const exact=candidates.filter((candidate:any)=>String(candidate.event_date_text??'')===String(oldValues.event_date_text??''))
    const matched=exact.length===1?exact[0]:candidates.length===1?candidates[0]:null
    if(matched){const currentValues=currentEventValues(matched),compared=compareSourceFields(currentValues,oldValues,values),safeUpdates=nonDestructiveSourceUpdates(compared,oldValues,values);if(Object.keys(safeUpdates).length)eventUpdates.push({event_id:matched.id,old_values:oldValues,next_values:safeUpdates})}
   }
   for(const person of file.people){
    const values=profileValues(person)
    if(values.birth_date_text)eventRows.push({event_type:'birth',title:'Birth',person_1_id:identityMap[person.xref],event_date:values.birth_date,event_date_end:values.birth_date_end,event_date_text:values.birth_date_text,event_date_precision:values.birth_date_precision,place_text:person.birth?.place??'',sources:[]})
    if(values.death_date_text)eventRows.push({event_type:'death',title:'Death',person_1_id:identityMap[person.xref],event_date:values.death_date,event_date_end:values.death_date_end,event_date_text:values.death_date_text,event_date_precision:values.death_date_precision,place_text:person.death?.place??'',sources:[]})
    for(const event of person.events??[])addPersonEvent(person,event)
   }
   for(const family of file.families){
    const spouses=family.spouses.map((xref:string)=>identityMap[xref]).filter(Boolean)
    for(let i=0;i<spouses.length;i++)for(let j=i+1;j<spouses.length;j++)addRelation('spouse',spouses[i],spouses[j])
    for(const parent of spouses)for(const childXref of family.children??[])addRelation('parent',parent,identityMap[childXref])
    const rawFamily=file.records.find((record:any)=>record.type==='FAM'&&record.xref===family.xref)
    const familyEventSources=(tag:string)=>{const node=(rawFamily?.raw?.children??[]).find((child:any)=>child.tag===tag);return(node?.children??[]).filter((child:any)=>child.tag==='SOUR'&&child.value).map((child:any)=>child.value)}
    for(const [detail,type,title,tag] of [[family.marriage,'marriage','Marriage','MARR'],[family.divorce,'divorce','Divorce',file.records.find((r:any)=>r.type==='FAM'&&r.xref===family.xref)?.raw?.children?.some((c:any)=>c.tag==='DIV')?'DIV':'DIVF'],[family.separation,'partnership','Separation','SEPR']] as any){
     if(detail&&(detail.rawDate||detail.place)&&spouses.length>=2){const date=personImportDate(detail.rawDate??'');eventRows.push({event_type:type,title,person_1_id:spouses[0],person_2_id:spouses[1],event_date:date.date,event_date_end:date.date_end,event_date_text:date.date_text,event_date_precision:date.date_precision,place_text:detail.place??'',sources:familyEventSources(tag)})}
    }
   }
   const placeValues=new Map()
   for(const person of file.people){for(const place of [person.birth?.place,person.death?.place,...(person.events??[]).map((e:any)=>e.place)].filter(Boolean))placeValues.set(String(place).trim().toLowerCase(),String(place).trim())}
   for(const family of file.families)for(const place of [family.marriage?.place,family.divorce?.place,family.separation?.place].filter(Boolean))placeValues.set(String(place).trim().toLowerCase(),String(place).trim())
   const sourceRecords=file.records.filter((record:any)=>record.type==='SOUR')
   const sourceChildren=(record:any)=>Array.isArray(record.raw?.children)?record.raw.children:[]
   const tagValue=(record:any,tag:string)=>sourceChildren(record).find((child:any)=>child.tag===tag)?.value
   const sourceRows=sourceRecords.map((record:any)=>({xref:record.xref,title:tagValue(record,'TITL')??record.raw?.value??'Untitled source',citation:tagValue(record,'PUBL')??tagValue(record,'TEXT')??'',repository:tagValue(record,'REPO')??null,url:tagValue(record,'WWW')??null,source_date_text:tagValue(record,'DATE')??null}))
   const citations:any[]=[]
   for(const person of file.people)for(const sourceXref of person.sources??[])citations.push({source_xref:sourceXref,family_member_id:identityMap[person.xref],citation_detail:''})
   for(const event of eventRows)event.sources=Array.isArray(event.sources)?event.sources:[]
   const personPlaces=file.people.flatMap((person:any)=>[{xref:person.xref,kind:'birth',place:person.birth?.place},{xref:person.xref,kind:'death',place:person.death?.place}].filter((row:any)=>row.place).map((row:any)=>({...row,person_id:identityMap[person.xref]})))
   const plan={source_sha256:body.source_sha256,identity_map:identityMap,people:newPeople,profile_updates:profileUpdates,relationships:[...relationshipRows.values()],events:eventRows,event_updates:eventUpdates,locations:[...placeValues.values()].map(place=>({label:place,place_text:place})),person_places:personPlaces,sources:sourceRows,citations,records:file.records.map((record:any)=>({record_type:record.type,original_xref:record.xref,raw_record:sourceRecord(record,file.people,file.families)}))}
   const applied=await db.rpc('apply_archive_gedcom_revision_v2',{p_plan:plan,p_actor_user_id:actor})
   if(applied.error)fail('Dynamic GEDCOM revision could not be applied safely.')
   return reply({status:applied.data?.status??'complete',applied:applied.data,preview:{...preview,identity_map:undefined,source_sha256:body.source_sha256,source_people:file.people.length,source_families:file.families.length}},200,headers)
  }

  if(action==='prepare_media'){
   const items=mapArray(body.items,'media list')
   const result=[]
   const catalog=await getMediaCatalog(db,actor)
   const storyHashes=new Set((catalog.story_photos??[]).map((photo:any)=>photo.checksum_sha256).filter((value:any)=>HASH.test(value??'')))
   const album=await db.from('family_media_albums').select('id').eq('family_id',FAMILY).eq('title','Archive media').maybeSingle();if(album.error||!album.data?.id)fail('Existing hosted archive album could not be matched.')
   for(const item of items){if(!UUID.test(item.id)||!HASH.test(item.sha256)||!HASH.test(item.thumbnail_sha256)||!['photo','video'].includes(item.media_kind)||!/^\.(jpg|jpeg|png|webp|mov|mp4)$/.test(item.extension)||!/^\.(jpg|png)$/.test(item.thumbnail_extension))fail('Media checksum or type is invalid.');if(item.media_kind==='video'&&item.bytes>15728640)fail('Video exceeds the 15 MiB limit.');if(!Number.isInteger(item.bytes)||item.bytes<0||item.bytes>67108864||!Number.isInteger(item.thumbnail_bytes)||item.thumbnail_bytes<0||item.thumbnail_bytes>12582912)fail('Media object exceeds configured limits.')
    const existing=await db.from('family_media_references').select('id,checksum_sha256').eq('family_id',FAMILY).eq('checksum_sha256',item.sha256).maybeSingle();if(existing.error)fail('Existing media checksum could not be checked.');if(existing.data){result.push({id:item.id,status:'duplicate',hosted_id:existing.data.id});continue}if(storyHashes.has(item.sha256)){result.push({id:item.id,status:'duplicate',hosted_id:null,source:'published_story'});continue}
    const idCollision=await db.from('family_media_references').select('id,checksum_sha256').eq('family_id',FAMILY).eq('id',item.id).maybeSingle();if(idCollision.error||idCollision.data)fail('Local media ID already belongs to a different hosted record; review required.')
    const original=`${FAMILY}/archive/${item.sha256}${item.extension}`,thumb=`${FAMILY}/thumbnails/${item.thumbnail_sha256}${item.thumbnail_extension}`
    const existingOriginal=await db.storage.from('family-archive-private').download(original);const originalExists=!existingOriginal.error&&Boolean(existingOriginal.data)
    const existingThumbnail=await db.storage.from('family-archive-private').download(thumb);const thumbnailExists=!existingThumbnail.error&&Boolean(existingThumbnail.data)
    const a=originalExists?null:await db.storage.from('family-archive-private').createSignedUploadUrl(original,{upsert:false});if(a?.error||(!originalExists&&!a?.data?.signedUrl))fail('Private original upload URL could not be created.')
    const b=thumbnailExists?null:await db.storage.from('family-archive-private').createSignedUploadUrl(thumb,{upsert:false});if(b?.error||(!thumbnailExists&&!b?.data?.signedUrl))fail('Private thumbnail upload URL could not be created.')
    result.push({id:item.id,status:'upload',album_id:album.data.id,object_path:original,thumbnail_object_path:thumb,original_exists:originalExists,thumbnail_exists:thumbnailExists,original_upload_url:a?.data?.signedUrl??null,thumbnail_upload_url:b?.data?.signedUrl??null})
   }
   return reply({status:'prepared',items:result},200,headers)
  }
  if(action==='finalize_media'){
   const item=body.item;if(!item||item.family_id!==FAMILY||!UUID.test(item.id)||!HASH.test(item.checksum_sha256)||!HASH.test(item.thumbnail_sha256))fail('Media finalization metadata is invalid.')
   const object=await db.storage.from('family-archive-private').download(item.object_path);if(object.error||object.data.size!==item.file_size_bytes)fail('Uploaded private original is missing or has the wrong size.')
   const bytes=new Uint8Array(await object.data.arrayBuffer());const digest=await crypto.subtle.digest('SHA-256',bytes);const actual=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');if(actual!==item.checksum_sha256)fail('Uploaded original checksum does not match.')
   const thumb=await db.storage.from('family-archive-private').download(item.thumbnail_object_path);if(thumb.error||thumb.data.size!==item.thumbnail_bytes)fail('Uploaded private thumbnail is missing or has the wrong size.')
   const thumbBytes=new Uint8Array(await thumb.data.arrayBuffer());const thumbDigest=await crypto.subtle.digest('SHA-256',thumbBytes);const thumbActual=[...new Uint8Array(thumbDigest)].map(x=>x.toString(16).padStart(2,'0')).join('');if(thumbActual!==item.thumbnail_sha256)fail('Uploaded thumbnail checksum does not match.')
   const rpc=await db.rpc('finalize_archive_sync_media',{p_item:item,p_actor_user_id:actor});if(rpc.error){const code=String(rpc.error.code??'DB_ERROR').replace(/[^A-Z0-9_]/gi,'').slice(0,24)||'DB_ERROR';fail(`Media metadata or approved tag links could not be finalized (${code}).`)}
   return reply({status:rpc.data?.status,id:rpc.data?.id},200,headers)
  }
  if(action==='link_profile_photo'){
   if(!UUID.test(body.media_id??'')||!Array.isArray(body.hosted_person_ids)||body.hosted_person_ids.length>20)fail('Profile photo link request is invalid.')
   for(const person of body.hosted_person_ids){if(!UUID.test(person))fail('Profile photo person ID is invalid.');const linked=await db.rpc('link_archive_profile_photo',{p_member_id:person,p_media_id:body.media_id,p_actor_user_id:actor});if(linked.error)fail('Profile photo link could not be applied safely.')}
   return reply({status:'complete',links:body.hosted_person_ids.length},200,headers)
  }
  if(action==='record_run'){
   const counts=body.counts;if(!counts||typeof counts!=='object'||Array.isArray(counts))fail('Sync summary is invalid.')
   const recorded=await db.rpc('record_archive_sync_run',{p_source_family_id:LOCAL_FAMILY,p_source_sha256:body.source_sha256,p_counts:counts,p_actor_user_id:actor});if(recorded.error)fail('Hosted sync summary could not be recorded.')
   return reply({status:'complete',run_id:recorded.data},200,headers)
  }
  if(action==='storage_usage'){
   const usage:any={status:'usage',buckets:{}}
   for(const bucket of ['family-archive-private','family-noticeboard-private','family-stories-private']){const queue=[FAMILY];let objects=0,bytes=0;while(queue.length){const prefix=queue.shift()!;for(let offset=0;;offset+=1000){const page=await db.storage.from(bucket).list(prefix,{limit:1000,offset});if(page.error)fail('Private Storage inventory could not be read.');const rows=page.data??[];for(const row of rows){if(row.id===null||row.metadata===null)queue.push(`${prefix}/${row.name}`);else{objects++;bytes+=Number(row.metadata?.size??0)}}if(rows.length<1000)break}}const details=await db.storage.getBucket(bucket);usage.buckets[bucket]={objects,bytes,max_file_size_bytes:details.data?.file_size_limit??null}}
   usage.project_quota='not exposed by Supabase Storage API';return reply(usage,200,headers)
  }
  return reply({error:'Unsupported action.'},400,headers)
 }catch(e){return reply({error:e instanceof Error?e.message:'Archive sync operation failed safely.'},409,headers)}
}
if(import.meta.main)Deno.serve(archiveSyncStage5Handler)
