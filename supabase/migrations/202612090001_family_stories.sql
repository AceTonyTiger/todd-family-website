-- Story-specific records keep member drafts private while retaining existing family_site_content stories.
create table public.family_stories (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete restrict,
  title text not null check (length(btrim(title)) between 1 and 180),
  body text not null default '',
  story_date date,
  story_date_text text,
  place_text text,
  status text not null default 'draft' check (status in ('draft','published')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id,id)
);
create index family_stories_feed on public.family_stories(family_id,status,published_at desc);
create table public.family_story_photos (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  story_id uuid not null,
  archive_media_id uuid references public.family_media_references(id) on delete set null,
  object_path text,
  thumbnail_path text,
  caption text not null default '',
  sort_order integer not null default 0,
  is_cover boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key(family_id,story_id) references public.family_stories(family_id,id) on delete cascade,
  check ((archive_media_id is not null and object_path is null and thumbnail_path is null) or (archive_media_id is null and object_path is not null and thumbnail_path is not null))
);
create index family_story_photos_order on public.family_story_photos(family_id,story_id,sort_order);
create table public.family_story_people (
  family_id uuid not null,
  story_id uuid not null,
  family_member_id uuid not null,
  primary key(story_id,family_member_id),
  foreign key(family_id,story_id) references public.family_stories(family_id,id) on delete cascade,
  foreign key(family_id,family_member_id) references public.family_members(family_id,id) on delete cascade
);
alter table public.family_stories enable row level security;
alter table public.family_story_photos enable row level security;
alter table public.family_story_people enable row level security;

create policy family_stories_read on public.family_stories for select to authenticated using (
  private.is_family_administrator(family_id)
  or (private.is_active_family_member(family_id) and status='published')
  or (author_id=auth.uid() and private.is_active_family_member(family_id))
);
create policy family_stories_insert on public.family_stories for insert to authenticated with check (
  author_id=auth.uid() and private.is_active_family_member(family_id)
  and not exists(select 1 from public.family_memberships m where m.family_id=family_stories.family_id and m.user_id=auth.uid() and m.role='read_only' and m.status='active')
);
create policy family_stories_update on public.family_stories for update to authenticated using (
  private.is_family_administrator(family_id) or (author_id=auth.uid() and private.is_active_family_member(family_id)
    and not exists(select 1 from public.family_memberships m where m.family_id=family_stories.family_id and m.user_id=auth.uid() and m.role='read_only' and m.status='active'))
) with check (
  private.is_family_administrator(family_id) or (author_id=auth.uid() and private.is_active_family_member(family_id)
    and not exists(select 1 from public.family_memberships m where m.family_id=family_stories.family_id and m.user_id=auth.uid() and m.role='read_only' and m.status='active'))
);
create policy family_stories_delete on public.family_stories for delete to authenticated using (private.is_family_administrator(family_id) or (author_id=auth.uid() and private.is_active_family_member(family_id)));
revoke all on public.family_stories from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.family_stories to authenticated;

create policy family_story_photos_read on public.family_story_photos for select to authenticated using (
  (private.is_family_administrator(family_id) or exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and (s.status='published' or s.author_id=auth.uid())))
  and (archive_media_id is null or private.can_view_family_media(family_id,archive_media_id))
);
create policy family_story_photos_write on public.family_story_photos for all to authenticated using (
  private.is_family_administrator(family_id) or exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and s.author_id=auth.uid())
) with check (
  (private.is_family_administrator(family_id) or exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and s.author_id=auth.uid()))
  and (archive_media_id is null or private.can_view_family_media(family_id,archive_media_id))
);
revoke all on public.family_story_photos from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.family_story_photos to authenticated;
create policy family_story_people_read on public.family_story_people for select to authenticated using (
  private.is_family_administrator(family_id) or (private.is_active_family_member(family_id) and exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and (s.status='published' or s.author_id=auth.uid())) and private.can_view_family_member(family_id,family_member_id))
);
create policy family_story_people_write on public.family_story_people for all to authenticated using (
  private.is_family_administrator(family_id) or (private.is_active_family_member(family_id) and exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and s.author_id=auth.uid()))
) with check (
  private.is_family_administrator(family_id) or (private.is_active_family_member(family_id) and exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and s.author_id=auth.uid()) and private.can_view_family_member(family_id,family_member_id))
);
revoke all on public.family_story_people from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.family_story_people to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('family-stories-private','family-stories-private',false,10485760,array['image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;
create policy family_story_objects_read on storage.objects for select to authenticated using (
  bucket_id='family-stories-private' and exists(
    select 1 from public.family_stories s where s.family_id::text=(storage.foldername(name))[1] and s.id::text=(storage.foldername(name))[2]
    and (private.is_family_administrator(s.family_id) or s.status='published' or s.author_id=auth.uid())
  )
);
create policy family_story_objects_insert on storage.objects for insert to authenticated with check (
  bucket_id='family-stories-private' and (storage.foldername(name))[3]=auth.uid()::text and exists(
    select 1 from public.family_stories s where s.family_id::text=(storage.foldername(name))[1] and s.id::text=(storage.foldername(name))[2]
    and (s.author_id=auth.uid() or private.is_family_administrator(s.family_id))
  )
);
create policy family_story_objects_update on storage.objects for update to authenticated using (
  bucket_id='family-stories-private' and (storage.foldername(name))[3]=auth.uid()::text and exists(
    select 1 from public.family_stories s where s.family_id::text=(storage.foldername(name))[1] and s.id::text=(storage.foldername(name))[2]
    and (s.author_id=auth.uid() or private.is_family_administrator(s.family_id))
  )
) with check (
  bucket_id='family-stories-private' and (storage.foldername(name))[3]=auth.uid()::text and exists(
    select 1 from public.family_stories s where s.family_id::text=(storage.foldername(name))[1] and s.id::text=(storage.foldername(name))[2]
    and (s.author_id=auth.uid() or private.is_family_administrator(s.family_id))
  )
);
create policy family_story_objects_delete on storage.objects for delete to authenticated using (
  bucket_id='family-stories-private' and exists(select 1 from public.family_stories s where s.family_id::text=(storage.foldername(name))[1] and s.id::text=(storage.foldername(name))[2] and (s.author_id=auth.uid() or private.is_family_administrator(s.family_id)))
);
