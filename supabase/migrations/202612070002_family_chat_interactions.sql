-- Persistent unread state and emoji reactions for the private family conversation.
create table public.family_notice_read_state (
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key(family_id,user_id)
);
alter table public.family_notice_read_state enable row level security;
create policy family_notice_read_state_self on public.family_notice_read_state for select to authenticated
  using(user_id=auth.uid() and private.is_active_family_member(family_id));
create policy family_notice_read_state_insert_self on public.family_notice_read_state for insert to authenticated
  with check(user_id=auth.uid() and private.is_active_family_member(family_id));
create policy family_notice_read_state_update_self on public.family_notice_read_state for update to authenticated
  using(user_id=auth.uid() and private.is_active_family_member(family_id))
  with check(user_id=auth.uid() and private.is_active_family_member(family_id));
revoke all on public.family_notice_read_state from public,anon,authenticated,service_role;
grant select,insert,update on public.family_notice_read_state to authenticated;

create table public.family_notice_reactions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  post_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null check(emoji in ('❤️','👍','😂','🎉','😮','🙏')),
  created_at timestamptz not null default now(),
  unique(post_id,user_id,emoji),
  foreign key(family_id,post_id) references public.family_notice_posts(family_id,id) on delete cascade
);
alter table public.family_notice_reactions enable row level security;
create policy family_notice_reactions_read on public.family_notice_reactions for select to authenticated
  using(private.can_view_family_notice_post(family_id,post_id));
create policy family_notice_reactions_add on public.family_notice_reactions for insert to authenticated
  with check(user_id=auth.uid() and private.can_contribute_family(family_id) and private.can_view_family_notice_post(family_id,post_id));
create policy family_notice_reactions_remove on public.family_notice_reactions for delete to authenticated
  using(user_id=auth.uid() and private.can_contribute_family(family_id));
revoke all on public.family_notice_reactions from public,anon,authenticated,service_role;
grant select,insert,delete on public.family_notice_reactions to authenticated;

-- Add Realtime change signals while RLS remains the source of row authorization.
do $$
begin
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='family_notice_reactions') then
    alter publication supabase_realtime add table public.family_notice_reactions;
  end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='family_notice_read_state') then
    alter publication supabase_realtime add table public.family_notice_read_state;
  end if;
end $$;

-- Shared Noticeboard announcements are an administrator action, even though
-- ordinary family discussion posts are visible immediately.
create function private.guard_family_notice_announcement()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if new.post_type='discussion' and new.category='notice' and not private.is_family_administrator(new.family_id) then
    raise exception 'administrator access required for announcements' using errcode='42501';
  end if;
  if new.pinned and not private.is_family_administrator(new.family_id) then
    raise exception 'administrator access required to pin Noticeboard posts' using errcode='42501';
  end if;
  return new;
end; $$;
create trigger family_notice_announcement_guard before insert on public.family_notice_posts
for each row execute function private.guard_family_notice_announcement();

create function public.archive_family_chat_photo(p_family_id uuid,p_post_id uuid,p_attachment_id uuid,p_person_ids uuid[],p_album_id uuid default null)
returns uuid language plpgsql security definer set search_path=''
as $$
declare a public.family_notice_attachments%rowtype; p public.family_notice_posts%rowtype; v_media uuid; v_person uuid;
begin
  if auth.uid() is null or not private.is_family_administrator(p_family_id) then raise exception 'administrator access required' using errcode='42501'; end if;
  select * into p from public.family_notice_posts where family_id=p_family_id and id=p_post_id and post_type='discussion' and category='message' and deleted_at is null;
  if not found then raise exception 'chat message is unavailable'; end if;
  select * into a from public.family_notice_attachments where family_id=p_family_id and post_id=p_post_id and id=p_attachment_id and media_kind='photo';
  if not found then raise exception 'chat photograph is unavailable'; end if;
  if p_album_id is not null and not exists(select 1 from public.family_media_albums where family_id=p_family_id and id=p_album_id) then raise exception 'album is outside this family'; end if;
  if exists(select 1 from unnest(coalesce(p_person_ids,'{}'::uuid[])) x where not exists(select 1 from public.family_members where family_id=p_family_id and id=x)) then raise exception 'profile is outside this family'; end if;
  select id into v_media from public.family_media_references where family_id=p_family_id and checksum_sha256=a.checksum_sha256 limit 1;
  if v_media is null then
    insert into public.family_media_references(family_id,bucket_id,object_path,media_kind,title,description,file_size_bytes,sensitivity,checksum_sha256,created_by,original_filename,thumbnail_object_path,album_id)
    values(p_family_id,'family-noticeboard-private',a.object_path,'photo',coalesce(nullif(p.body,''),a.original_filename),'Shared in Family Chat',a.file_size_bytes,'general',a.checksum_sha256,a.uploaded_by,a.original_filename,a.object_path,p_album_id)
    returning id into v_media;
  elsif p_album_id is not null then
    update public.family_media_references set album_id=p_album_id where family_id=p_family_id and id=v_media and (album_id is null or album_id=p_album_id);
  end if;
  foreach v_person in array coalesce(p_person_ids,'{}'::uuid[]) loop
    insert into public.family_media_people(family_id,media_id,family_member_id,role) values(p_family_id,v_media,v_person,'depicted') on conflict do nothing;
  end loop;
  return v_media;
end; $$;
revoke all on function public.archive_family_chat_photo(uuid,uuid,uuid,uuid[],uuid) from public,anon,authenticated,service_role;
grant execute on function public.archive_family_chat_photo(uuid,uuid,uuid,uuid[],uuid) to authenticated;
