-- Local/hosted additive migration for authenticated feature content.
create table public.family_site_content (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  feature_key text not null check (feature_key in (
    'remembering','family-stories','historical-archive','family-map','family-recipes',
    'family-events','noticeboard','personal-scrapbooks','timeline'
  )),
  title text not null check (length(btrim(title)) between 1 and 180),
  description text not null default '',
  body text not null default '',
  event_date date,
  event_date_text text,
  event_date_precision text not null default 'unknown'
    check (event_date_precision in ('exact','approximate','before','after','between','year','month','unknown')),
  place_text text,
  sensitivity text not null default 'sensitive' check (sensitivity in ('general','sensitive','child')),
  moderation_status text not null default 'approved' check (moderation_status in ('pending','approved')),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id,id)
);
create index family_site_content_listing on public.family_site_content(family_id,feature_key,event_date,created_at desc);

create table public.family_site_content_people (
  family_id uuid not null,
  content_id uuid not null,
  family_member_id uuid not null,
  primary key(content_id,family_member_id),
  foreign key(family_id,content_id) references public.family_site_content(family_id,id) on delete cascade,
  foreign key(family_id,family_member_id) references public.family_members(family_id,id) on delete cascade
);

create table public.family_site_content_media (
  family_id uuid not null,
  content_id uuid not null,
  media_id uuid not null,
  primary key(content_id,media_id),
  foreign key(family_id,content_id) references public.family_site_content(family_id,id) on delete cascade,
  foreign key(family_id,media_id) references public.family_media_references(family_id,id) on delete cascade
);

alter table public.family_site_content enable row level security;
alter table public.family_site_content_people enable row level security;
alter table public.family_site_content_media enable row level security;

create policy site_content_member_read on public.family_site_content for select to authenticated
using (
  (select private.is_family_administrator(family_id))
  or ((select private.is_active_family_member(family_id)) and moderation_status='approved' and sensitivity='general')
);
create policy site_content_admin_manage on public.family_site_content for all to authenticated
using ((select private.is_family_administrator(family_id)))
with check ((select private.is_family_administrator(family_id)));

create policy site_content_people_member_read on public.family_site_content_people for select to authenticated
using (
  (select private.is_family_administrator(family_id))
  or (
    (select private.is_active_family_member(family_id))
    and exists(select 1 from public.family_site_content c where c.family_id=family_site_content_people.family_id and c.id=family_site_content_people.content_id and c.moderation_status='approved' and c.sensitivity='general')
    and (select private.can_view_family_member(family_id,family_member_id))
  )
);
create policy site_content_people_admin_manage on public.family_site_content_people for all to authenticated
using ((select private.is_family_administrator(family_id)))
with check (
  (select private.is_family_administrator(family_id))
  and (select private.can_view_family_member(family_id,family_member_id))
);

create policy site_content_media_member_read on public.family_site_content_media for select to authenticated
using (
  (select private.is_family_administrator(family_id))
  or (
    (select private.is_active_family_member(family_id))
    and exists(select 1 from public.family_site_content c where c.family_id=family_site_content_media.family_id and c.id=family_site_content_media.content_id and c.moderation_status='approved' and c.sensitivity='general')
    and (select private.can_view_family_media(family_id,media_id))
  )
);
create policy site_content_media_admin_manage on public.family_site_content_media for all to authenticated
using ((select private.is_family_administrator(family_id)))
with check (
  (select private.is_family_administrator(family_id))
  and (select private.can_view_family_media(family_id,media_id))
);

revoke all on public.family_site_content,public.family_site_content_people,public.family_site_content_media from public,anon,authenticated;
grant select,insert,update,delete on public.family_site_content,public.family_site_content_people,public.family_site_content_media to authenticated;

