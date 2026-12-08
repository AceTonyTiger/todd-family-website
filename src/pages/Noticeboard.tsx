import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useViewAs } from '../auth/ViewAsContext'
import './noticeboard.css'

type Person={id:string;given_names:string;surname:string;birth_date:string|null}
type Attachment={id:string;original_filename:string;media_kind:'photo'|'document';content_type:string;file_size_bytes:number;checksum_sha256:string;url?:string}
type Reply={id:string;author_user_id:string;body:string;created_at:string;deleted_at:string|null;family_notice_likes:Array<{user_id:string}>}
type Reaction={id:string;user_id:string;emoji:string}
type Post={id:string;author_user_id:string;post_type:'discussion'|'contribution';category:string;title:string;body:string;link_url:string|null;suggestion:Record<string,any>;moderation_status:string;moderation_note:string;pinned:boolean;created_at:string;updated_at:string;family_notice_post_people:Array<{family_member_id:string}>;family_notice_attachments:Attachment[];family_notice_replies:Reply[];family_notice_likes:Array<{user_id:string}>;family_notice_reactions:Reaction[]}
type Notice={id:string;notification_type:string;post_id:string|null;message:string;created_at:string;read_at:string|null}
const familyIdPattern=/^[0-9a-f-]{36}$/i
function niceDate(value:string){return new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(value))}
function safeFilename(value:string){return value.normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g,'_').slice(-100)||'attachment'}

export function Noticeboard({onNavigate}:{onNavigate:(page:string)=>void}){
  const {client,membership,user}=useAuth()
  const {actualRole,effectiveRole}=useViewAs()
  const familyId=membership?.family_id??''
  const administrator=actualRole==='administrator'&&effectiveRole==='administrator'
  const canContribute=effectiveRole!=='read_only'
  const [posts,setPosts]=useState<Post[]>([])
  const [people,setPeople]=useState<Person[]>([])
  const [names,setNames]=useState<Record<string,string>>({})
  const [avatars,setAvatars]=useState<Record<string,string>>({})
  const [notices,setNotices]=useState<Notice[]>([])
  const [signedFiles,setSignedFiles]=useState<Record<string,string>>({})
  const [replyText,setReplyText]=useState<Record<string,string>>({})
  const [editing,setEditing]=useState<string|null>(null)
  const [announcementForm,setAnnouncementForm]=useState<{title:string;body:string}>({title:'',body:''})
  const [announcementEditing,setAnnouncementEditing]=useState<string|null>(null)
  const [announcementOpen,setAnnouncementOpen]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [status]=useState('')
  const [chatDraft,setChatDraft]=useState('')
  const [chatFiles,setChatFiles]=useState<File[]>([])
  const [chatLink,setChatLink]=useState('')
  const autoScrollRef=useRef(true)
  const forceScrollRef=useRef(false)
  const chatHistoryRef=useRef<HTMLDivElement|null>(null)

  const load=useCallback(async()=>{
    if(!client||!familyId||!familyIdPattern.test(familyId))return
    setError('')
    const [postResult,personResult,noticeResult]=await Promise.all([
      (administrator?client.from('family_notice_posts').select('id,author_user_id,post_type,category,title,body,link_url,suggestion,moderation_status,moderation_note,pinned,created_at,updated_at,family_notice_post_people(family_member_id),family_notice_attachments(id,original_filename,media_kind,content_type,file_size_bytes,checksum_sha256),family_notice_replies(id,author_user_id,body,created_at,deleted_at,family_notice_likes(user_id)),family_notice_likes(user_id),family_notice_reactions(id,user_id,emoji)').eq('family_id',familyId):client.from('family_notice_posts').select('id,author_user_id,post_type,category,title,body,link_url,suggestion,moderation_status,moderation_note,pinned,created_at,updated_at,family_notice_post_people(family_member_id),family_notice_attachments(id,original_filename,media_kind,content_type,file_size_bytes,checksum_sha256),family_notice_replies(id,author_user_id,body,created_at,deleted_at,family_notice_likes(user_id)),family_notice_likes(user_id),family_notice_reactions(id,user_id,emoji)').eq('family_id',familyId).or(`moderation_status.eq.approved,author_user_id.eq.${user?.id??''}`)).is('deleted_at',null).order('pinned',{ascending:false}).order('created_at',{ascending:false}).limit(100),
      client.from('family_members').select('id,given_names,surname,birth_date').eq('family_id',familyId).eq('moderation_status','approved').order('surname').order('given_names'),
      client.from('family_notice_notifications').select('id,notification_type,post_id,message,created_at,read_at').eq('family_id',familyId).order('created_at',{ascending:false}).limit(50),
    ])
    if(postResult.error||personResult.error||noticeResult.error){setError('The private Noticeboard could not load. Check your active membership and local database migration.');return}
    const loadedPosts=(postResult.data??[]) as unknown as Post[]
    const scroller=chatHistoryRef.current;autoScrollRef.current=forceScrollRef.current||!scroller||scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<140;forceScrollRef.current=false
    setPosts(loadedPosts);setPeople((personResult.data??[]) as Person[]);setNotices((noticeResult.data??[]) as Notice[])
    const ids=[...new Set([...loadedPosts.map(p=>p.author_user_id),...loadedPosts.flatMap(p=>p.family_notice_replies.map(r=>r.author_user_id))])]
    if(ids.length){const {data}=await client.rpc('get_family_notice_member_names',{p_family_id:familyId,p_user_ids:ids});setNames(Object.fromEntries((data??[]).map((row:any)=>[row.user_id,row.display_name])));const profileResult=await client.from('family_user_profiles').select('user_id,avatar_path').in('user_id',ids);const urls:Record<string,string>={};for(const row of profileResult.data??[]){const path=row.avatar_path as string|null;if(!path)continue;if(/^https:\/\//i.test(path)){urls[row.user_id]=path;continue}const slash=path.indexOf('/');if(slash>0){const signed=await client.storage.from(path.slice(0,slash)).createSignedUrl(path.slice(slash+1),60);if(!signed.error&&signed.data?.signedUrl)urls[row.user_id]=signed.data.signedUrl}}setAvatars(urls)}
    const attachmentIds=loadedPosts.flatMap(p=>p.family_notice_attachments.map(a=>a.id))
    if(attachmentIds.length){const signedFiles:Record<string,string>={};for(let index=0;index<attachmentIds.length;index+=100){const signed=await client.functions.invoke('create-noticeboard-attachment-url',{body:{family_id:familyId,attachment_ids:attachmentIds.slice(index,index+100),expires_in:60}});if(!signed.error)Object.assign(signedFiles,signed.data?.signed_urls??{})}setSignedFiles(signedFiles)}
  },[client,familyId,canContribute,administrator,user?.id])
  useEffect(()=>{void load()},[load])
  // Refresh the shared feed when family members add or change visible items.
  // Realtime is only a refresh signal; row visibility remains governed by RLS.
  useEffect(()=>{
    if(!client||!familyId)return
    const channel=client.channel(`family-noticeboard-${familyId}`)
      .on('postgres_changes',{event:'*',schema:'public',table:'family_notice_posts',filter:`family_id=eq.${familyId}`},()=>void load())
      .on('postgres_changes',{event:'*',schema:'public',table:'family_notice_replies',filter:`family_id=eq.${familyId}`},()=>void load())
      .on('postgres_changes',{event:'*',schema:'public',table:'family_notice_likes',filter:`family_id=eq.${familyId}`},()=>void load())
      .on('postgres_changes',{event:'*',schema:'public',table:'family_notice_reactions',filter:`family_id=eq.${familyId}`},()=>void load())
      .subscribe()
    return()=>{void client.removeChannel(channel)}
  },[client,familyId,load])
  useEffect(()=>{const timer=window.setInterval(()=>void load(),60000);return()=>window.clearInterval(timer)},[load])

  const unread=notices.filter(n=>!n.read_at).length
  const chatPosts=useMemo(()=>posts.filter(p=>p.post_type==='discussion'&&p.category==='message').sort((a,b)=>a.created_at.localeCompare(b.created_at)),[posts])
  const announcements=useMemo(()=>posts.filter(p=>p.post_type==='discussion'&&p.category==='notice'&&p.pinned),[posts])
  async function saveAnnouncement(event:FormEvent){event.preventDefault();if(!client||!user||!administrator)return;setBusy(true);const values={title:announcementForm.title.trim(),body:announcementForm.body.trim(),pinned:true,updated_at:new Date().toISOString()};const result=announcementEditing?await client.from('family_notice_posts').update(values).eq('id',announcementEditing):await client.from('family_notice_posts').insert({family_id:familyId,author_user_id:user.id,post_type:'discussion',category:'notice',...values,moderation_status:'approved'});if(result.error)setError('The announcement could not be saved.');else{setAnnouncementOpen(false);setAnnouncementEditing(null);setAnnouncementForm({title:'',body:''});await load()}setBusy(false)}
  useEffect(()=>{const el=chatHistoryRef.current;if(el&&autoScrollRef.current)el.scrollTop=el.scrollHeight},[chatPosts.length])

  async function submitReply(event:FormEvent,post:Post){event.preventDefault();if(!client||!user||!canContribute)return;const body=(replyText[post.id]??'').trim();if(!body)return;const {error:e}=await client.from('family_notice_replies').insert({family_id:familyId,post_id:post.id,author_user_id:user.id,body});if(e){setError('Your reply could not be sent.');return}setReplyText(v=>({...v,[post.id]:''}));await load()}
  async function toggleLike(postId:string,replyId?:string,liked=false){if(!client||!user||!canContribute)return;if(liked)await client.from('family_notice_likes').delete().eq('family_id',familyId).eq('user_id',user.id).match(replyId?{reply_id:replyId}:{post_id:postId});else await client.from('family_notice_likes').insert({family_id:familyId,user_id:user.id,...(replyId?{reply_id:replyId}:{post_id:postId})});await load()}
  async function removePost(post:Post){if(!client||!user||!window.confirm('Remove this post from the Noticeboard?'))return;const {error:e}=await client.from('family_notice_posts').update({deleted_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('family_id',familyId).eq('id',post.id);if(e)setError('This post could not be removed.');else await load()}
  async function markRead(row:Notice){if(!client||row.read_at)return;await client.from('family_notice_notifications').update({read_at:new Date().toISOString()}).eq('id',row.id);await load()}
  async function sendChat(event:FormEvent){event.preventDefault();if(!client||!user||!canContribute||(!chatDraft.trim()&&!chatFiles.length&&!chatLink.trim()))return;setBusy(true);setError('');
    if(chatLink.trim()&&!/^https:\/\//i.test(chatLink.trim())){setError('Website links must use HTTPS.');setBusy(false);return}
    if(chatFiles.length>5||chatFiles.some(f=>f.size>15*1024*1024||!['image/jpeg','image/png','image/webp','application/pdf'].includes(f.type))){setError('Choose up to five JPEG, PNG, WebP or PDF files, each 15 MiB or smaller.');setBusy(false);return}
    const fileDigests=new Map<File,string>();for(const file of chatFiles){const bytes=await file.arrayBuffer();fileDigests.set(file,[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join(''))}
    if(fileDigests.size){const hashes=[...fileDigests.values()];const [noticeFiles,archiveFiles]=await Promise.all([client.from('family_notice_attachments').select('checksum_sha256').eq('family_id',familyId).in('checksum_sha256',hashes),client.from('family_media_references').select('checksum_sha256').eq('family_id',familyId).in('checksum_sha256',hashes)]);if(noticeFiles.error||archiveFiles.error){setError('Duplicate-file verification failed. Nothing was sent.');setBusy(false);return}const existing=new Set([...(noticeFiles.data??[]).map((x:any)=>x.checksum_sha256),...(archiveFiles.data??[]).map((x:any)=>x.checksum_sha256)]);if([...fileDigests.values()].some(x=>existing.has(x))){setError('That file already exists in the family archive. Nothing was sent.');setBusy(false);return}}
    const result=editing?{data:{id:editing},error:null}:await client.from('family_notice_posts').insert({family_id:familyId,author_user_id:user.id,post_type:'discussion',category:'message',title:'Family chat',body:chatDraft.trim(),link_url:chatLink.trim()||null,moderation_status:'approved'}).select('id').single();if(result.error||!result.data){setError('Your chat message could not be sent.');setBusy(false);return}
    if(editing){const changed=await client.from('family_notice_posts').update({body:chatDraft.trim(),link_url:chatLink.trim()||null,updated_at:new Date().toISOString()}).eq('id',editing);if(changed.error){setError('Your chat message could not be updated.');setBusy(false);return}}
    for(const file of chatFiles){const digest=fileDigests.get(file)!;const path=`${familyId}/posts/${result.data.id}/${digest}-${safeFilename(file.name)}`;const uploaded=await client.storage.from('family-noticeboard-private').upload(path,file,{contentType:file.type,upsert:false});if(uploaded.error){setError('The message was sent, but a private attachment upload failed.');break}const meta=await client.from('family_notice_attachments').insert({family_id:familyId,post_id:result.data.id,uploaded_by:user.id,object_path:path,original_filename:file.name,media_kind:file.type==='application/pdf'?'document':'photo',content_type:file.type,file_size_bytes:file.size,checksum_sha256:digest});if(meta.error){await client.storage.from('family-noticeboard-private').remove([path]);setError('The message was sent, but an attachment record could not be saved.');break}}
    setChatDraft('');setChatLink('');setChatFiles([]);setEditing(null);setBusy(false);forceScrollRef.current=true;await load();requestAnimationFrame(()=>{const el=chatHistoryRef.current;if(el&&autoScrollRef.current)el.scrollTop=el.scrollHeight})
  }
  async function toggleReaction(postId:string,emoji:string,active:boolean){if(!client||!user||!canContribute)return;if(active)await client.from('family_notice_reactions').delete().eq('family_id',familyId).eq('post_id',postId).eq('user_id',user.id).eq('emoji',emoji);else await client.from('family_notice_reactions').insert({family_id:familyId,post_id:postId,user_id:user.id,emoji});await load()}


  return <main className="noticeboard-page"><div className="noticeboard-wrap">
    <header className="noticeboard-hero"><p className="eyebrow">Our Family Heritage · community</p><h1>Family Noticeboard</h1><p>Share news, ask questions, and help preserve family memories together.</p>{canContribute&&<button className="notice-primary" type="button" onClick={()=>{try{sessionStorage.setItem('todd-archive-contribution-category','upcoming_event')}catch{};onNavigate('archive-contributions')}}>Suggest an upcoming family event</button>}</header>
    {error&&<p className="noticeboard-error" role="alert">{error}</p>}{status&&<p className="noticeboard-status" role="status">{status}</p>}
    <section className="notice-announcements" aria-label="Pinned announcements"><header className="notice-section-heading"><div><p className="eyebrow">Family updates</p><h2>Announcements</h2></div>{administrator&&<button className="notice-primary" type="button" onClick={()=>{setAnnouncementEditing(null);setAnnouncementForm({title:'',body:''});setAnnouncementOpen(v=>!v)}}>{announcementOpen?'Close':'Create Announcement'}</button>}</header>
      {announcements.map(post=><article className="notice-announcement" key={post.id}><p className="notice-pin-label">📌 Pinned announcement</p><h3>{post.title}</h3><p>{post.body}</p><time>{niceDate(post.created_at)}</time>{administrator&&<div className="notice-announcement-actions"><button type="button" onClick={()=>{setAnnouncementEditing(post.id);setAnnouncementForm({title:post.title,body:post.body});setAnnouncementOpen(true)}}>Edit</button><button type="button" onClick={async()=>{await client?.from('family_notice_posts').update({pinned:false,updated_at:new Date().toISOString()}).eq('id',post.id);await load()}}>Unpin</button></div>}</article>)}
      {!announcements.length&&<p className="notice-empty compact">No pinned announcements yet.</p>}
      {administrator&&announcementOpen&&<form className="notice-announcement-form" onSubmit={e=>void saveAnnouncement(e)}><label>Announcement title<input required maxLength={180} value={announcementForm.title} onChange={e=>setAnnouncementForm(v=>({...v,title:e.target.value}))}/></label><label>Details<textarea required rows={3} maxLength={12000} value={announcementForm.body} onChange={e=>setAnnouncementForm(v=>({...v,body:e.target.value}))}/></label><div className="notice-form-actions"><button className="notice-primary" disabled={busy}>{busy?'Saving…':announcementEditing?'Save announcement':'Publish announcement'}</button></div></form>}
    </section>
    <div className="noticeboard-layout">
      <section className="notice-chat-panel" aria-label="Family Chat">
        <header className="notice-section-heading"><div><p className="eyebrow">Always together</p><h2>Family Chat</h2></div><span className="notice-live-indicator">Live</span></header>
        <div className="notice-chat-history" ref={chatHistoryRef} aria-live="polite">
          {chatPosts.map(post=>{const related=post.family_notice_post_people.map(x=>people.find(p=>p.id===x.family_member_id)).filter(Boolean) as Person[];const visibleReplies=post.family_notice_replies.filter(r=>!r.deleted_at);return <article className={`notice-chat-message ${post.author_user_id===user?.id?'own':''}`} key={post.id}>
            <div className="notice-author"><span className="notice-avatar">{avatars[post.author_user_id]?<img src={avatars[post.author_user_id]} alt=""/>:(names[post.author_user_id]??'F').slice(0,1).toUpperCase()}</span><strong>{names[post.author_user_id]??'Family member'}</strong><time>{niceDate(post.created_at)}</time></div>
            {post.body&&<p className="notice-post-body">{post.body}</p>}{post.link_url&&<a className="notice-link" href={post.link_url} target="_blank" rel="noopener noreferrer">Open shared link ↗</a>}
            {related.length>0&&<p className="notice-related">Related: {related.map(p=>`${p.given_names} ${p.surname}`).join(', ')}</p>}
            {post.family_notice_attachments.length>0&&<div className="notice-attachments">{post.family_notice_attachments.map(file=>{const url=signedFiles[file.id];return <a key={file.id} href={url??'#'} target="_blank" rel="noopener noreferrer" download={file.original_filename} className="notice-attachment">{file.media_kind==='photo'&&url?<img src={url} alt={file.original_filename} loading="lazy"/>:<span className="notice-file-icon">{file.media_kind==='document'?'▤':'▧'}</span>}<span>{file.original_filename}</span></a>})}</div>}
            {post.author_user_id===user?.id&&<div className="notice-own-actions"><button className="notice-text-action" type="button" onClick={()=>{setEditing(post.id);setChatDraft(post.body);setChatLink(post.link_url??'');chatHistoryRef.current?.scrollTo({top:chatHistoryRef.current.scrollHeight,behavior:'smooth'})}}>Edit message</button><button className="notice-text-action" type="button" onClick={()=>void removePost(post)}>Delete message</button></div>}
            <div className="notice-reaction-row">{['❤️','👍','😂','🎉','😮','🙏'].map(emoji=>{const rows=post.family_notice_reactions.filter(r=>r.emoji===emoji);const active=rows.some(r=>r.user_id===user?.id);return <button key={emoji} type="button" disabled={!canContribute} aria-pressed={active} onClick={()=>void toggleReaction(post.id,emoji,active)}>{emoji} {rows.length||''}</button>})}</div>
            <div className="notice-replies">{visibleReplies.map(reply=>{const liked=reply.family_notice_likes.some(x=>x.user_id===user?.id);return <div className="notice-reply" key={reply.id}><p><strong>{names[reply.author_user_id]??'Family member'}</strong><time>{niceDate(reply.created_at)}</time></p><div>{reply.body}</div><button type="button" disabled={!canContribute} onClick={()=>void toggleLike(post.id,reply.id,liked)}>♥ {reply.family_notice_likes.length||''}</button>{administrator&&<button type="button" onClick={async()=>{await client?.from('family_notice_replies').update({deleted_at:new Date().toISOString()}).eq('id',reply.id);await load()}}>Hide reply</button>}</div>})}
              {canContribute&&<form className="notice-reply-form" onSubmit={e=>void submitReply(e,post)}><input aria-label="Reply to message" placeholder="Reply…" value={replyText[post.id]??''} onChange={e=>setReplyText(v=>({...v,[post.id]:e.target.value}))}/><button disabled={busy||!(replyText[post.id]??'').trim()}>Reply</button></form>}
            </div>
            {administrator&&<button className="notice-text-action" type="button" onClick={()=>void removePost(post)}>Moderate · remove message</button>}
          </article>})}
          {!chatPosts.length&&<div className="notice-empty"><span>✦</span><h3>Start a family conversation</h3><p>Messages appear immediately for active family members.</p></div>}
        </div>
        {canContribute&&<form className="notice-chat-composer" onSubmit={sendChat}><textarea aria-label="Write a family chat message" rows={2} maxLength={6000} value={chatDraft} onChange={e=>setChatDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();if(chatDraft.trim()||chatFiles.length||chatLink.trim())void sendChat(e as any)}}} placeholder="Write a message…"/><div className="notice-chat-tools"><label className="notice-file-button" title="Attach photographs or files">▧<input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>setChatFiles(Array.from(e.target.files??[]).slice(0,5))}/></label><button type="button" onClick={()=>setChatDraft(v=>v+' 😊')} aria-label="Add emoji">☺</button><input className="notice-chat-link" type="url" value={chatLink} onChange={e=>setChatLink(e.target.value)} placeholder="https:// link" aria-label="Website link"/><small>{chatFiles.length?`${chatFiles.length} attachment(s) selected · `:''}Enter to send · Shift+Enter for a new line</small><button className="notice-send-button" disabled={busy||(!chatDraft.trim()&&!chatFiles.length&&!chatLink.trim())} aria-label="Send message">➤ <span>Send</span></button></div></form>}
      </section>
    </div>
    <details className="notice-notifications"><summary>Notifications {unread>0&&<b>{unread}</b>}</summary>{notices.length?notices.map(n=><button key={n.id} className={n.read_at?'read':''} onClick={()=>void markRead(n)}><strong>{n.message}</strong><time>{niceDate(n.created_at)}</time>{!n.read_at&&<span>New</span>}</button>):<p>You’re all caught up.</p>}</details>
    {!canContribute&&<p className="notice-readonly-note">This account has read-only access. You can read the family conversation and approved announcements.</p>}
  </div></main>
}
