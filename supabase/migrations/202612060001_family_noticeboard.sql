-- Invitation-only community feed, private messages, and moderated archive contributions.
create table public.family_notice_posts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  author_user_id uuid not null references auth.users(id) on delete restrict,
  post_type text not null check (post_type in ('discussion','contribution')),
  category text not null check (category in ('message','story','link','notice','photo','document','amendment','missing_relative','relationship','memory')),
  title text not null check (length(btrim(title)) between 1 and 180),
  body text not null default '' check (length(body) <= 12000),
  link_url text,
  suggestion jsonb not null default '{}'::jsonb check (jsonb_typeof(suggestion)='object'),
  moderation_status text not null check (moderation_status in ('pending','approved','rejected','needs_info')),
  moderation_note text not null default '',
  pinned boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id,id),
  check ((post_type='discussion' and category in ('message','story','link','notice') and moderation_status='approved')
      or (post_type='contribution' and category in ('photo','document','amendment','missing_relative','relationship','memory') and moderation_status in ('pending','approved','rejected','needs_info'))),
  check (link_url is null or (link_url ~ '^https://[^[:space:]]+$' and length(link_url)<=2000))
);
create index family_notice_posts_feed on public.family_notice_posts(family_id,created_at desc) where deleted_at is null;
create index family_notice_posts_review on public.family_notice_posts(family_id,moderation_status,created_at) where post_type='contribution';

create table public.family_notice_post_people (
  family_id uuid not null,
  post_id uuid not null,
  family_member_id uuid not null,
  primary key(post_id,family_member_id),
  foreign key(family_id,post_id) references public.family_notice_posts(family_id,id) on delete cascade,
  foreign key(family_id,family_member_id) references public.family_members(family_id,id) on delete restrict
);
create table public.family_notice_post_events (
  family_id uuid not null,
  post_id uuid not null,
  event_id uuid not null,
  primary key(post_id,event_id),
  foreign key(family_id,post_id) references public.family_notice_posts(family_id,id) on delete cascade,
  foreign key(family_id,event_id) references public.family_events(family_id,id) on delete restrict
);
create table public.family_notice_attachments (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  post_id uuid not null,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  object_path text not null,
  original_filename text not null,
  media_kind text not null check(media_kind in ('photo','document')),
  content_type text not null check(content_type in ('image/jpeg','image/png','image/webp','application/pdf')),
  file_size_bytes bigint not null check(file_size_bytes between 1 and 15728640),
  checksum_sha256 text not null check(checksum_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  unique(family_id,id),
  unique(family_id,checksum_sha256),
  unique(object_path),
  foreign key(family_id,post_id) references public.family_notice_posts(family_id,id) on delete cascade,
  check(split_part(object_path,'/',1)=family_id::text)
);
create index family_notice_attachments_post on public.family_notice_attachments(family_id,post_id,created_at);

create table public.family_notice_replies (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  post_id uuid not null,
  author_user_id uuid not null references auth.users(id) on delete restrict,
  body text not null check(length(btrim(body)) between 1 and 6000),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(family_id,id),
  foreign key(family_id,post_id) references public.family_notice_posts(family_id,id) on delete cascade
);
create index family_notice_replies_post on public.family_notice_replies(family_id,post_id,created_at);

create table public.family_notice_likes (
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid,
  reply_id uuid,
  created_at timestamptz not null default now(),
  check(num_nonnulls(post_id,reply_id)=1),
  unique(post_id,user_id),
  unique(reply_id,user_id),
  foreign key(family_id,post_id) references public.family_notice_posts(family_id,id) on delete cascade,
  foreign key(family_id,reply_id) references public.family_notice_replies(family_id,id) on delete cascade
);

create table public.family_private_messages (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  thread_id uuid not null,
  sender_user_id uuid not null references auth.users(id) on delete restrict,
  recipient_user_id uuid not null references auth.users(id) on delete restrict,
  body text not null check(length(btrim(body)) between 1 and 6000),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  check(sender_user_id<>recipient_user_id)
);
create index family_private_messages_thread on public.family_private_messages(family_id,thread_id,created_at);
create index family_private_messages_inbox on public.family_private_messages(family_id,recipient_user_id,read_at,created_at desc);

create table public.family_notice_notifications (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  notification_type text not null check(notification_type in ('reply','contribution_decision','private_message')),
  post_id uuid,
  reply_id uuid,
  message_id uuid,
  message text not null default '',
  read_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key(family_id,post_id) references public.family_notice_posts(family_id,id) on delete cascade,
  foreign key(family_id,reply_id) references public.family_notice_replies(family_id,id) on delete cascade,
  foreign key(message_id) references public.family_private_messages(id) on delete cascade
);
create index family_notice_notifications_inbox on public.family_notice_notifications(family_id,recipient_user_id,read_at,created_at desc);

create table public.family_notice_decision_history (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  post_id uuid not null,
  administrator_user_id uuid not null references auth.users(id) on delete restrict,
  decision text not null check(decision in ('approved','rejected','needs_info','pinned','unpinned','moderated')),
  note text not null default '',
  created_at timestamptz not null default now(),
  foreign key(family_id,post_id) references public.family_notice_posts(family_id,id) on delete cascade
);

create function private.can_view_family_notice_post(p_family_id uuid,p_post_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$
  select (select private.is_family_administrator(p_family_id)) or (
    (select private.is_active_family_member(p_family_id)) and exists(
      select 1 from public.family_notice_posts p where p.family_id=p_family_id and p.id=p_post_id and p.deleted_at is null
        and (p.author_user_id=(select auth.uid()) or p.moderation_status='approved')
    )
  );
$$;

create function public.get_family_notice_member_names(p_family_id uuid,p_user_ids uuid[])
returns table(user_id uuid,display_name text)
language plpgsql stable security definer set search_path=''
as $$
begin
  if auth.uid() is null or not private.is_active_family_member(p_family_id) then raise exception 'active family membership required'; end if;
  return query select m.user_id,coalesce(nullif(btrim(up.display_name),''),'Family member')
    from public.family_memberships m left join public.family_user_profiles up on up.user_id=m.user_id
    where m.family_id=p_family_id and m.status='active' and m.user_id=any(coalesce(p_user_ids,'{}'::uuid[]));
end; $$;

create function public.get_family_notice_recipients(p_family_id uuid)
returns table(user_id uuid,display_name text,role text)
language plpgsql stable security definer set search_path=''
as $$
begin
  if auth.uid() is null or not private.can_contribute_family(p_family_id) then raise exception 'family member contribution access required'; end if;
  return query select m.user_id,coalesce(nullif(btrim(up.display_name),''),'Family member'),m.role
    from public.family_memberships m left join public.family_user_profiles up on up.user_id=m.user_id
    where m.family_id=p_family_id and m.status='active' and m.user_id<>auth.uid() order by up.display_name nulls last;
end; $$;

create function public.review_family_notice_post(p_family_id uuid,p_post_id uuid,p_decision text,p_note text default '',p_apply jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_post public.family_notice_posts%rowtype;
  v_attachment public.family_notice_attachments%rowtype;
  v_person_id uuid;
  v_second_id uuid;
  v_new_person uuid;
  v_relationship uuid;
  v_media uuid;
  v_story uuid;
  v_field text;
  v_value text;
  v_people uuid[];
  v_album uuid;
  v_event uuid;
  v_actor uuid:=auth.uid();
begin
  if v_actor is null or not private.is_family_administrator(p_family_id) then raise exception 'administrator access required' using errcode='42501'; end if;
  if p_decision not in ('approved','rejected','needs_info') then raise exception 'invalid review decision'; end if;
  select * into v_post from public.family_notice_posts where family_id=p_family_id and id=p_post_id for update;
  if not found or v_post.post_type<>'contribution' or v_post.deleted_at is not null then raise exception 'contribution is unavailable'; end if;
  if p_decision='approved' and v_post.moderation_status<>'approved' then
    if v_post.category='amendment' then
      v_person_id:=nullif(p_apply->>'target_member_id','')::uuid; v_field:=p_apply->>'field'; v_value:=p_apply->>'value';
      if v_field not in ('given_names','surname','biography','birth_date','death_date','birth_date_text','death_date_text') or v_person_id is null then raise exception 'valid amendment target and field required'; end if;
      if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) then raise exception 'amendment profile is outside this family'; end if;
      if v_field in ('birth_date','death_date') then execute format('update public.family_members set %I=nullif($1,'''')::date,updated_at=now() where family_id=$2 and id=$3',v_field) using v_value,p_family_id,v_person_id;
      else execute format('update public.family_members set %I=$1,updated_at=now() where family_id=$2 and id=$3',v_field) using coalesce(v_value,''),p_family_id,v_person_id; end if;
    elsif v_post.category='missing_relative' then
      if length(btrim(coalesce(p_apply->>'given_names','')))=0 or length(btrim(coalesce(p_apply->>'surname','')))=0 then raise exception 'new relative name is required'; end if;
      insert into public.family_members(family_id,given_names,surname,birth_date,birth_date_precision,living_status,sensitivity,moderation_status,created_by)
      values(p_family_id,btrim(p_apply->>'given_names'),btrim(p_apply->>'surname'),nullif(p_apply->>'birth_date','')::date,case when nullif(p_apply->>'birth_date','') is null then 'unknown' else 'exact' end,'unknown','general','approved',v_post.author_user_id) returning id into v_new_person;
      v_person_id:=nullif(p_apply->>'related_member_id','')::uuid;
      if v_person_id is not null then
        if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) then raise exception 'related person is outside this family'; end if;
        v_field:=p_apply->>'relationship_type';
        if v_field not in ('parent','spouse','partner','step_parent','adoptive_parent','guardian','sibling','other') then raise exception 'invalid relationship type'; end if;
        insert into public.family_relationships(family_id,person_1_id,person_2_id,relationship_type,confidence,sensitivity,moderation_status,created_by,notes)
        values(p_family_id,case when v_field in ('parent','step_parent','adoptive_parent','guardian') then v_new_person else v_person_id end,
          case when v_field in ('parent','step_parent','adoptive_parent','guardian') then v_person_id else v_new_person end,v_field,'known','general','approved',v_post.author_user_id,'Approved from a Family Noticeboard contribution') returning id into v_relationship;
      end if;
    elsif v_post.category='relationship' then
      v_person_id:=nullif(p_apply->>'person_1_id','')::uuid; v_second_id:=nullif(p_apply->>'person_2_id','')::uuid; v_field:=p_apply->>'relationship_type';
      if v_person_id is null or v_second_id is null or v_person_id=v_second_id or v_field not in ('parent','spouse','partner','step_parent','adoptive_parent','guardian','sibling','other') then raise exception 'valid relationship details required'; end if;
      if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) or not exists(select 1 from public.family_members where family_id=p_family_id and id=v_second_id) then raise exception 'relationship profiles are outside this family'; end if;
      insert into public.family_relationships(family_id,person_1_id,person_2_id,relationship_type,confidence,sensitivity,moderation_status,created_by,notes)
      values(p_family_id,v_person_id,v_second_id,v_field,'known','general','approved',v_post.author_user_id,'Approved from a Family Noticeboard contribution') returning id into v_relationship;
    elsif v_post.category='photo' then
      if not exists(select 1 from public.family_notice_attachments where family_id=p_family_id and post_id=p_post_id and media_kind='photo') then raise exception 'photo attachment required'; end if;
      v_album:=nullif(p_apply->>'album_id','')::uuid;
      if v_album is not null and not exists(select 1 from public.family_media_albums where family_id=p_family_id and id=v_album) then raise exception 'album is outside this family'; end if;
      v_people:=array(select jsonb_array_elements_text(coalesce(p_apply->'person_ids','[]'::jsonb))::uuid);
      if exists(select 1 from unnest(v_people) x where not exists(select 1 from public.family_members p where p.family_id=p_family_id and p.id=x)) then raise exception 'photo profile is outside this family'; end if;
      for v_attachment in select * from public.family_notice_attachments where family_id=p_family_id and post_id=p_post_id and media_kind='photo' order by created_at loop
        insert into public.family_media_references(family_id,bucket_id,object_path,media_kind,title,description,file_size_bytes,captured_date,captured_date_text,captured_date_precision,sensitivity,checksum_sha256,created_by,original_filename,thumbnail_object_path,album_id)
        values(p_family_id,'family-noticeboard-private',v_attachment.object_path,'photo',v_post.title,v_post.body,v_attachment.file_size_bytes,nullif(p_apply->>'captured_date','')::date,
          nullif(p_apply->>'captured_date_text',''),case when nullif(p_apply->>'captured_date','') is null then 'unknown' else 'exact' end,'general',v_attachment.checksum_sha256,v_post.author_user_id,v_attachment.original_filename,v_attachment.object_path,v_album) returning id into v_media;
        foreach v_person_id in array v_people loop insert into public.family_media_people(family_id,media_id,family_member_id,role) values(p_family_id,v_media,v_person_id,'depicted') on conflict do nothing; end loop;
      end loop;
    elsif v_post.category='memory' then
      insert into public.family_site_content(family_id,feature_key,title,description,body,event_date,event_date_text,event_date_precision,sensitivity,moderation_status,created_by,updated_by)
      values(p_family_id,'family-stories',v_post.title,'',v_post.body,nullif(p_apply->>'event_date','')::date,nullif(p_apply->>'event_date_text',''),
        case when nullif(p_apply->>'event_date','') is null then 'unknown' else 'exact' end,'general','approved',v_post.author_user_id,v_actor) returning id into v_story;
      v_people:=array(select jsonb_array_elements_text(coalesce(p_apply->'person_ids','[]'::jsonb))::uuid);
      foreach v_person_id in array v_people loop
        if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) then raise exception 'memory profile is outside this family'; end if;
        insert into public.family_site_content_people(family_id,content_id,family_member_id) values(p_family_id,v_story,v_person_id) on conflict do nothing;
      end loop;
    elsif v_post.category='document' then
      if not exists(select 1 from public.family_notice_attachments where family_id=p_family_id and post_id=p_post_id and media_kind='document') then raise exception 'document attachment required'; end if;
      v_people:=array(select jsonb_array_elements_text(coalesce(p_apply->'person_ids','[]'::jsonb))::uuid);
      foreach v_person_id in array v_people loop
        if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) then raise exception 'document profile is outside this family'; end if;
        insert into public.family_notice_post_people(family_id,post_id,family_member_id) values(p_family_id,p_post_id,v_person_id) on conflict do nothing;
      end loop;
      for v_attachment in select * from public.family_notice_attachments where family_id=p_family_id and post_id=p_post_id and media_kind='document' loop
        insert into public.family_media_references(family_id,bucket_id,object_path,media_kind,title,description,file_size_bytes,sensitivity,checksum_sha256,created_by,original_filename)
        values(p_family_id,'family-noticeboard-private',v_attachment.object_path,'document',v_post.title,v_post.body,v_attachment.file_size_bytes,'general',v_attachment.checksum_sha256,v_post.author_user_id,v_attachment.original_filename)
        returning id into v_media;
        foreach v_person_id in array v_people loop
          insert into public.family_media_people(family_id,media_id,family_member_id,role) values(p_family_id,v_media,v_person_id,'document_subject') on conflict do nothing;
        end loop;
      end loop;
      v_event:=nullif(p_apply->>'event_id','')::uuid;
      if v_event is not null then
        if not exists(select 1 from public.family_events where family_id=p_family_id and id=v_event) then raise exception 'document event is outside this family'; end if;
        insert into public.family_notice_post_events(family_id,post_id,event_id) values(p_family_id,p_post_id,v_event) on conflict do nothing;
        insert into public.family_media_events(family_id,media_id,event_id)
        select p_family_id,m.id,v_event from public.family_media_references m
        join public.family_notice_attachments a on a.family_id=m.family_id and a.object_path=m.object_path
        where a.family_id=p_family_id and a.post_id=p_post_id and a.media_kind='document'
        on conflict do nothing;
      end if;
    end if;
  end if;
  update public.family_notice_posts set moderation_status=p_decision,moderation_note=coalesce(p_note,''),updated_at=now() where family_id=p_family_id and id=p_post_id;
  insert into public.family_notice_decision_history(family_id,post_id,administrator_user_id,decision,note) values(p_family_id,p_post_id,v_actor,p_decision,coalesce(p_note,''));
  return jsonb_build_object('status',p_decision,'new_person_id',v_new_person,'relationship_id',v_relationship,'media_id',v_media,'story_id',v_story);
end; $$;

create function private.noticeboard_reply_notification()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_post public.family_notice_posts%rowtype;
begin
  select * into v_post from public.family_notice_posts where family_id=new.family_id and id=new.post_id;
  if v_post.deleted_at is null then
    insert into public.family_notice_notifications(family_id,recipient_user_id,actor_user_id,notification_type,post_id,reply_id,message)
    select new.family_id,participants.user_id,new.author_user_id,'reply',new.post_id,new.id,'New reply to a family conversation'
    from (select v_post.author_user_id as user_id union select r.author_user_id from public.family_notice_replies r where r.family_id=new.family_id and r.post_id=new.post_id) participants
    where participants.user_id<>new.author_user_id;
  end if;
  return new;
end; $$;
create trigger family_notice_reply_notification after insert on public.family_notice_replies for each row execute function private.noticeboard_reply_notification();

create function private.noticeboard_decision_notification()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if old.moderation_status is distinct from new.moderation_status and new.post_type='contribution' then
    if new.moderation_status in ('approved','rejected','needs_info') then
      insert into public.family_notice_notifications(family_id,recipient_user_id,actor_user_id,notification_type,post_id,message)
      values(new.family_id,new.author_user_id,auth.uid(),'contribution_decision',new.id,
        case new.moderation_status when 'approved' then 'Your contribution was approved' when 'rejected' then 'Your contribution was declined' else 'An administrator requested more information' end);
    end if;
  end if;
  return new;
end; $$;
create trigger family_notice_decision_notification after update of moderation_status on public.family_notice_posts for each row execute function private.noticeboard_decision_notification();

create function private.noticeboard_message_notification()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  insert into public.family_notice_notifications(family_id,recipient_user_id,actor_user_id,notification_type,message_id,message)
  values(new.family_id,new.recipient_user_id,new.sender_user_id,'private_message',new.id,'New private message');
  return new;
end; $$;
create trigger family_private_message_notification after insert on public.family_private_messages for each row execute function private.noticeboard_message_notification();

create function private.protect_family_notice_post_update()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if private.is_family_administrator(old.family_id) then return new; end if;
  if not private.can_contribute_family(old.family_id) or old.author_user_id<>auth.uid() then raise exception 'post owner contribution access required'; end if;
  if new.post_type is distinct from old.post_type or new.category is distinct from old.category or new.moderation_status is distinct from old.moderation_status
    or new.moderation_note is distinct from old.moderation_note or new.pinned is distinct from old.pinned or new.suggestion is distinct from old.suggestion
    or new.family_id is distinct from old.family_id or new.author_user_id is distinct from old.author_user_id then raise exception 'post workflow fields are administrator-only'; end if;
  if old.post_type='contribution' and old.moderation_status not in ('pending','needs_info') then raise exception 'reviewed contribution content is locked'; end if;
  return new;
end; $$;
create trigger family_notice_post_update_guard before update on public.family_notice_posts for each row execute function private.protect_family_notice_post_update();

alter table public.family_notice_posts enable row level security;
alter table public.family_notice_post_people enable row level security;
alter table public.family_notice_post_events enable row level security;
alter table public.family_notice_attachments enable row level security;
alter table public.family_notice_replies enable row level security;
alter table public.family_notice_likes enable row level security;
alter table public.family_private_messages enable row level security;
alter table public.family_notice_notifications enable row level security;
alter table public.family_notice_decision_history enable row level security;

create policy family_notice_posts_read on public.family_notice_posts for select to authenticated using (private.can_view_family_notice_post(family_id,id));
create policy family_notice_posts_insert on public.family_notice_posts for insert to authenticated with check (
  author_user_id=auth.uid() and private.can_contribute_family(family_id)
  and ((post_type='discussion' and moderation_status='approved' and category in ('message','story','link','notice'))
    or (post_type='contribution' and moderation_status='pending' and category in ('photo','document','amendment','missing_relative','relationship','memory')))
);
create policy family_notice_posts_update on public.family_notice_posts for update to authenticated
  using (private.is_family_administrator(family_id) or (private.can_contribute_family(family_id) and author_user_id=auth.uid()))
  with check (private.is_family_administrator(family_id) or (private.can_contribute_family(family_id) and author_user_id=auth.uid()));

create policy family_notice_post_people_read on public.family_notice_post_people for select to authenticated using (private.can_view_family_notice_post(family_id,post_id));
create policy family_notice_post_people_add on public.family_notice_post_people for insert to authenticated with check (
  private.can_contribute_family(family_id) and private.can_view_family_member(family_id,family_member_id)
  and exists(select 1 from public.family_notice_posts p where p.family_id=family_id and p.id=post_id and p.author_user_id=auth.uid())
);
create policy family_notice_post_people_admin on public.family_notice_post_people for all to authenticated using (private.is_family_administrator(family_id)) with check (private.is_family_administrator(family_id) and private.can_view_family_member(family_id,family_member_id));
create policy family_notice_post_events_read on public.family_notice_post_events for select to authenticated using (private.can_view_family_notice_post(family_id,post_id));
create policy family_notice_post_events_admin on public.family_notice_post_events for all to authenticated using (private.is_family_administrator(family_id)) with check (private.is_family_administrator(family_id) and private.can_view_family_event(family_id,event_id));

create policy family_notice_attachments_read on public.family_notice_attachments for select to authenticated using (private.can_view_family_notice_post(family_id,post_id));
create policy family_notice_attachments_insert on public.family_notice_attachments for insert to authenticated with check (
  uploaded_by=auth.uid() and private.can_contribute_family(family_id)
  and exists(select 1 from public.family_notice_posts p where p.family_id=family_id and p.id=post_id and p.author_user_id=auth.uid() and p.deleted_at is null)
);
create policy family_notice_attachments_admin_delete on public.family_notice_attachments for delete to authenticated using (private.is_family_administrator(family_id));
create policy family_notice_attachments_author_delete on public.family_notice_attachments for delete to authenticated using (uploaded_by=auth.uid() and private.can_contribute_family(family_id) and exists(select 1 from public.family_notice_posts p where p.family_id=family_notice_attachments.family_id and p.id=family_notice_attachments.post_id and p.author_user_id=auth.uid() and p.moderation_status='pending'));

create policy family_notice_replies_read on public.family_notice_replies for select to authenticated using (private.can_view_family_notice_post(family_id,post_id));
create policy family_notice_replies_insert on public.family_notice_replies for insert to authenticated with check (author_user_id=auth.uid() and private.can_contribute_family(family_id) and private.can_view_family_notice_post(family_id,post_id));
create policy family_notice_replies_update on public.family_notice_replies for update to authenticated using (private.is_family_administrator(family_id) or (private.can_contribute_family(family_id) and author_user_id=auth.uid())) with check (private.is_family_administrator(family_id) or (private.can_contribute_family(family_id) and author_user_id=auth.uid()));

create policy family_notice_likes_read on public.family_notice_likes for select to authenticated using (
  private.is_active_family_member(family_id) and
  ((post_id is not null and private.can_view_family_notice_post(family_id,post_id)) or (reply_id is not null and exists(select 1 from public.family_notice_replies r where r.family_id=family_id and r.id=reply_id and private.can_view_family_notice_post(family_id,r.post_id))))
);
create policy family_notice_likes_insert on public.family_notice_likes for insert to authenticated with check (
  user_id=auth.uid() and private.can_contribute_family(family_id) and
  ((post_id is not null and private.can_view_family_notice_post(family_id,post_id)) or (reply_id is not null and exists(select 1 from public.family_notice_replies r where r.family_id=family_id and r.id=reply_id and private.can_view_family_notice_post(family_id,r.post_id))))
);
create policy family_notice_likes_delete on public.family_notice_likes for delete to authenticated using (user_id=auth.uid() and private.can_contribute_family(family_id));

create policy family_private_messages_participants_read on public.family_private_messages for select to authenticated using (
  private.is_active_family_member(family_id) and (sender_user_id=auth.uid() or recipient_user_id=auth.uid())
);
create policy family_private_messages_send on public.family_private_messages for insert to authenticated with check (
  sender_user_id=auth.uid() and private.can_contribute_family(family_id) and exists(select 1 from public.family_memberships r where r.family_id=family_id and r.user_id=recipient_user_id and r.status='active')
);
create policy family_private_messages_read_state on public.family_private_messages for update to authenticated using (recipient_user_id=auth.uid() and private.is_active_family_member(family_id)) with check (recipient_user_id=auth.uid() and private.is_active_family_member(family_id));

create policy family_notice_notifications_self_read on public.family_notice_notifications for select to authenticated using (recipient_user_id=auth.uid() and private.is_active_family_member(family_id));
create policy family_notice_notifications_self_update on public.family_notice_notifications for update to authenticated using (recipient_user_id=auth.uid() and private.is_active_family_member(family_id)) with check (recipient_user_id=auth.uid() and private.is_active_family_member(family_id));
create policy family_notice_decision_history_read on public.family_notice_decision_history for select to authenticated using (private.is_family_administrator(family_id) or (private.is_active_family_member(family_id) and exists(select 1 from public.family_notice_posts p where p.family_id=family_id and p.id=post_id and p.author_user_id=auth.uid())));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('family-noticeboard-private','family-noticeboard-private',false,15728640,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy family_notice_storage_read on storage.objects for select to authenticated using (
  bucket_id='family-noticeboard-private' and exists(select 1 from public.family_notice_attachments a where a.family_id=split_part(name,'/',1)::uuid and a.object_path=name and private.can_view_family_notice_post(a.family_id,a.post_id))
);
create policy family_notice_storage_upload on storage.objects for insert to authenticated with check (
  bucket_id='family-noticeboard-private' and split_part(name,'/',2)='posts' and private.can_contribute_family(split_part(name,'/',1)::uuid)
  and exists(select 1 from public.family_notice_posts p where p.family_id=split_part(name,'/',1)::uuid and p.id=split_part(name,'/',3)::uuid and p.author_user_id=auth.uid() and p.deleted_at is null)
);
create policy family_notice_storage_delete on storage.objects for delete to authenticated using (
  bucket_id='family-noticeboard-private' and exists(select 1 from public.family_notice_attachments a join public.family_notice_posts p on p.family_id=a.family_id and p.id=a.post_id where a.object_path=name and (private.is_family_administrator(p.family_id) or (private.can_contribute_family(p.family_id) and p.author_user_id=auth.uid())))
);
create policy family_notice_storage_anon_guard on storage.objects as restrictive for all to anon using(bucket_id<>'family-noticeboard-private') with check(bucket_id<>'family-noticeboard-private');

revoke all on public.family_notice_posts,public.family_notice_post_people,public.family_notice_post_events,public.family_notice_attachments,public.family_notice_replies,public.family_notice_likes,public.family_private_messages,public.family_notice_notifications,public.family_notice_decision_history from public,anon,authenticated,service_role;
grant select,insert on public.family_notice_posts to authenticated;
grant update(title,body,link_url,deleted_at,updated_at,pinned,moderation_status,moderation_note) on public.family_notice_posts to authenticated;
grant select,insert on public.family_notice_post_people to authenticated;
grant delete on public.family_notice_post_people to authenticated;
grant select,insert,update,delete on public.family_notice_post_events to authenticated;
grant select,insert,delete on public.family_notice_attachments to authenticated;
grant select,insert on public.family_notice_replies to authenticated;
grant update(body,deleted_at,updated_at) on public.family_notice_replies to authenticated;
grant select,insert,delete on public.family_notice_likes to authenticated;
grant select,insert on public.family_private_messages to authenticated;
grant update(read_at) on public.family_private_messages to authenticated;
grant select on public.family_notice_notifications to authenticated;
grant update(read_at) on public.family_notice_notifications to authenticated;
grant select on public.family_notice_decision_history to authenticated;

revoke all on function private.can_view_family_notice_post(uuid,uuid) from public,anon;
grant execute on function private.can_view_family_notice_post(uuid,uuid) to authenticated;
revoke all on function public.get_family_notice_member_names(uuid,uuid[]) from public,anon;
grant execute on function public.get_family_notice_member_names(uuid,uuid[]) to authenticated;
revoke all on function public.get_family_notice_recipients(uuid) from public,anon;
grant execute on function public.get_family_notice_recipients(uuid) to authenticated;
revoke all on function public.review_family_notice_post(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.review_family_notice_post(uuid,uuid,text,text,jsonb) to authenticated;
revoke all on function private.noticeboard_reply_notification() from public,anon,authenticated;
revoke all on function private.noticeboard_decision_notification() from public,anon,authenticated;
revoke all on function private.noticeboard_message_notification() from public,anon,authenticated;
revoke all on function private.protect_family_notice_post_update() from public,anon,authenticated;
