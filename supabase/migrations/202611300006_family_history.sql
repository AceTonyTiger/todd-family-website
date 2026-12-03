-- Dedicated long-form family history, separate from ordinary family story entries.
create table public.family_history_pages (
  family_id uuid primary key references public.families(id) on delete cascade,
  introduction text not null default '',
  body_markdown text not null default '',
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.family_history_people (
  family_id uuid not null references public.families(id) on delete cascade,
  family_member_id uuid not null,
  primary key (family_id,family_member_id),
  foreign key (family_id,family_member_id) references public.family_members(family_id,id) on delete cascade
);

create table public.family_history_media (
  family_id uuid not null references public.families(id) on delete cascade,
  media_id uuid not null,
  primary key (family_id,media_id),
  foreign key (family_id,media_id) references public.family_media_references(family_id,id) on delete cascade
);

alter table public.family_history_pages enable row level security;
alter table public.family_history_people enable row level security;
alter table public.family_history_media enable row level security;

create policy family_history_member_read on public.family_history_pages for select to authenticated
  using ((select private.is_active_family_member(family_id)));
create policy family_history_admin_manage on public.family_history_pages for all to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)));

create policy family_history_people_member_read on public.family_history_people for select to authenticated
  using ((select private.is_active_family_member(family_id)) and (select private.can_view_family_member(family_id,family_member_id)));
create policy family_history_people_admin_manage on public.family_history_people for all to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)) and (select private.can_view_family_member(family_id,family_member_id)));

create policy family_history_media_member_read on public.family_history_media for select to authenticated
  using ((select private.is_active_family_member(family_id)) and (select private.can_view_family_media(family_id,media_id)));
create policy family_history_media_admin_manage on public.family_history_media for all to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)) and (select private.can_view_family_media(family_id,media_id)));

revoke all on public.family_history_pages,public.family_history_people,public.family_history_media from public,anon,authenticated;
grant select,insert,update,delete on public.family_history_pages,public.family_history_people,public.family_history_media to authenticated;
