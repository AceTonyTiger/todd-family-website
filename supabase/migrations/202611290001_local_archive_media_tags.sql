-- Local archive media ingestion and Finder tag review. Additive and private.
-- This migration is intended for the isolated local stack first; do not apply remotely.

create table public.family_media_albums (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  title text not null,
  description text not null default '',
  sensitivity text not null default 'sensitive' check (sensitivity in ('general','sensitive','child')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (family_id, id),
  unique (family_id, title)
);
alter table public.family_media_references add column album_id uuid;
alter table public.family_media_references add constraint family_media_album_same_family_fk
  foreign key (family_id, album_id) references public.family_media_albums(family_id, id) on delete set null (album_id);

create table public.family_media_tag_reviews (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  media_id uuid not null,
  tag_text text not null,
  tag_kind text not null check (tag_kind in ('person','event','location','unknown')),
  candidate_family_member_ids uuid[] not null default '{}',
  matched_family_member_id uuid,
  candidate_event_ids uuid[] not null default '{}',
  matched_event_id uuid,
  candidate_location_ids uuid[] not null default '{}',
  matched_location_id uuid,
  review_status text not null default 'needs_review' check (review_status in ('needs_review','resolved','ignored')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  foreign key (family_id, media_id) references public.family_media_references(family_id, id) on delete cascade,
  foreign key (family_id, matched_family_member_id) references public.family_members(family_id, id) on delete restrict,
  foreign key (family_id, matched_event_id) references public.family_events(family_id, id) on delete restrict,
  foreign key (family_id, matched_location_id) references public.family_locations(family_id, id) on delete restrict,
  check (length(btrim(tag_text)) > 0)
);
create index family_media_tag_reviews_status on public.family_media_tag_reviews(family_id, review_status);

alter table public.family_media_albums enable row level security;
alter table public.family_media_tag_reviews enable row level security;
create policy media_album_member_read on public.family_media_albums for select to authenticated
  using ((select private.is_family_administrator(family_id)) or
    ((select private.is_active_family_member(family_id)) and sensitivity = 'general'));
create policy media_album_admin_manage on public.family_media_albums for all to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)));
create policy media_tag_review_admin_only on public.family_media_tag_reviews for all to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)));
revoke all on public.family_media_albums, public.family_media_tag_reviews from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.family_media_albums, public.family_media_tag_reviews to authenticated;

-- Preserve originals, including the archive's MOV, in a private local bucket.
update storage.buckets set public = false, file_size_limit = 67108864,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','application/pdf',
    'audio/mpeg','audio/mp4','audio/x-m4a','video/mp4','video/quicktime']
where id = 'family-archive-private';
