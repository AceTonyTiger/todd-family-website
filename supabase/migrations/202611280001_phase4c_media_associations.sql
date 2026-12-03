-- Phase 4C: family scoped media links and descriptive metadata.
-- Additive only: original Storage objects are never updated by this migration.

alter table public.family_members
  add column alternate_names text[] not null default '{}';
create index family_members_alternate_names_gin on public.family_members using gin (alternate_names);

alter table public.family_media_references
  add column historical_story text not null default '',
  add column location_id uuid;

alter table public.family_media_references
  add constraint family_media_location_same_family_fk
  foreign key (family_id, location_id)
  references public.family_locations(family_id, id) on delete restrict;

create table public.family_media_events (
  family_id uuid not null,
  media_id uuid not null,
  event_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (media_id, event_id),
  foreign key (family_id, media_id) references public.family_media_references(family_id, id) on delete cascade,
  foreign key (family_id, event_id) references public.family_events(family_id, id) on delete cascade
);

create index family_media_events_family_event on public.family_media_events(family_id, event_id);

-- Unknown people stay separate from identified member associations so that
-- an administrator can resolve them later without changing the source media.
create table public.family_media_unidentified_people (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  media_id uuid not null,
  label text not null default 'Unidentified person',
  notes text not null default '',
  identified_family_member_id uuid,
  created_at timestamptz not null default now(),
  unique (family_id, id),
  foreign key (family_id, media_id) references public.family_media_references(family_id, id) on delete cascade,
  foreign key (family_id, identified_family_member_id) references public.family_members(family_id, id) on delete restrict,
  check (length(btrim(label)) > 0)
);

create index family_media_unidentified_media on public.family_media_unidentified_people(family_id, media_id);

-- A separate link table avoids exposing a profile image ID through a member
-- row unless both the profile and media independently pass privacy checks.
create table public.family_member_profile_media (
  family_id uuid not null,
  family_member_id uuid not null,
  media_id uuid not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  primary key (family_id, family_member_id),
  foreign key (family_id, family_member_id) references public.family_members(family_id, id) on delete cascade,
  foreign key (family_id, media_id) references public.family_media_references(family_id, id) on delete cascade
);

create index family_member_profile_media_media on public.family_member_profile_media(family_id, media_id);

-- The existing importer maps imported INDI xrefs on the staged record. This
-- trigger copies only alias metadata for newly created people; explicit
-- duplicate resolutions keep the existing profile's names untouched.
create function private.copy_imported_member_aliases()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.record_type = 'INDI' and new.mapped_entity_type = 'family_member'
    and new.mapped_entity_id is not null and new.validation_state = 'valid' then
    update public.family_members
      set alternate_names = coalesce(array(select jsonb_array_elements_text(coalesce(new.raw_record->'alternate_names', '[]'::jsonb))), '{}')
      where family_id = new.family_id and id = new.mapped_entity_id;
  end if;
  return new;
end;
$$;
revoke all on function private.copy_imported_member_aliases() from public, anon, authenticated;
create trigger imported_member_aliases_after_mapping
  after update of mapped_entity_id, mapped_entity_type on public.family_import_records
  for each row execute function private.copy_imported_member_aliases();

alter table public.family_events drop constraint family_events_event_type_check;
alter table public.family_events add constraint family_events_event_type_check check (event_type in (
  'birth', 'marriage', 'wedding', 'anniversary', 'family_gathering', 'reunion', 'celebration',
  'partnership', 'divorce', 'death', 'residence', 'education', 'occupation', 'military_service',
  'migration', 'achievement', 'tradition', 'other'
));

create or replace function private.can_view_family_location(target_family_id uuid, target_location_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_locations l
      where l.family_id = target_family_id and l.id = target_location_id
        and l.moderation_status = 'approved' and l.sensitivity = 'general'
    )
  );
$$;

revoke all on function private.can_view_family_location(uuid, uuid) from public, anon;
grant execute on function private.can_view_family_location(uuid, uuid) to authenticated;

create or replace function private.can_view_family_media(target_family_id uuid, target_media_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_media_references mr
      where mr.family_id = target_family_id and mr.id = target_media_id
        and mr.sensitivity = 'general'
        and (mr.location_id is null or (select private.can_view_family_location(mr.family_id, mr.location_id)))
        and not exists (
          select 1 from public.family_media_people mp
          where mp.family_id = mr.family_id and mp.media_id = mr.id
            and not (select private.can_view_family_member(mp.family_id, mp.family_member_id))
        )
        and not exists (
          select 1 from public.family_media_events me
          where me.family_id = mr.family_id and me.media_id = mr.id
            and not (select private.can_view_family_event(me.family_id, me.event_id))
        )
    )
  );
$$;

alter table public.family_media_events enable row level security;
alter table public.family_media_unidentified_people enable row level security;
alter table public.family_member_profile_media enable row level security;

create policy media_events_member_read on public.family_media_events for select to authenticated
  using ((select private.can_view_family_media(family_id, media_id))
    and (select private.can_view_family_event(family_id, event_id)));
create policy media_events_admin_manage on public.family_media_events for all to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)));

create policy media_unidentified_member_read on public.family_media_unidentified_people for select to authenticated
  using ((select private.can_view_family_media(family_id, media_id))
    and (identified_family_member_id is null or (select private.can_view_family_member(family_id, identified_family_member_id))));
create policy media_unidentified_admin_manage on public.family_media_unidentified_people for all to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)));

create policy profile_media_member_read on public.family_member_profile_media for select to authenticated
  using ((select private.can_view_family_member(family_id, family_member_id))
    and (select private.can_view_family_media(family_id, media_id)));
create policy profile_media_admin_manage on public.family_member_profile_media for all to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id))
    and (select private.can_view_family_media(family_id, media_id)));

revoke all on public.family_media_events, public.family_media_unidentified_people, public.family_member_profile_media
  from public, anon, authenticated, service_role;
grant select on public.family_media_events, public.family_media_unidentified_people, public.family_member_profile_media to authenticated;
grant insert, update, delete on public.family_media_events, public.family_media_unidentified_people, public.family_member_profile_media to authenticated;

-- Existing media grants remain table-scoped. Only administrators pass these
-- new write policies; anonymous and read-only users cannot change associations.
