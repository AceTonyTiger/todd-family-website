-- Local family archive record review and citation-preserving event consolidation.
-- Additive: no existing family rows are changed by this migration.

create table public.family_record_review_decisions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  issue_key text not null,
  issue_type text not null check (issue_type in ('duplicate_profile','conflicting_date','duplicate_event','conflicting_relationship')),
  entity_ids uuid[] not null default '{}',
  resolution text not null check (resolution in ('keep_separate','date_verified','relationship_verified','reviewed_manually','merged_events')),
  resolution_note text not null default '',
  reviewed_by uuid not null references auth.users(id) on delete restrict,
  reviewed_at timestamptz not null default now(),
  unique (family_id, issue_key)
);

alter table public.family_record_review_decisions enable row level security;
create policy record_review_admin_read on public.family_record_review_decisions
  for select to authenticated using ((select private.is_family_administrator(family_id)));
create policy record_review_admin_insert on public.family_record_review_decisions
  for insert to authenticated with check ((select private.is_family_administrator(family_id)) and reviewed_by = (select auth.uid()));
create policy record_review_admin_update on public.family_record_review_decisions
  for update to authenticated using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)) and reviewed_by = (select auth.uid()));
revoke all on public.family_record_review_decisions from public, anon, authenticated, service_role;
grant select, insert, update on public.family_record_review_decisions to authenticated;

create or replace function private.normalize_family_event_title(p_title text)
returns text language sql immutable set search_path = ''
as $$
  select case regexp_replace(upper(trim(coalesce(p_title,''))), '[^A-Z0-9]', '', 'g')
    when 'BIRT' then 'birth' when 'BIRTH' then 'birth'
    when 'DEAT' then 'death' when 'DEATH' then 'death'
    when 'MARR' then 'marriage' when 'MARRIAGE' then 'marriage'
    when 'BAPM' then 'baptism' when 'BAPT' then 'baptism' when 'BAPTISM' then 'baptism'
    when 'CHR' then 'christening' when 'CHRA' then 'christening'
    when 'BURI' then 'burial' when 'BURIAL' then 'burial'
    when 'CREM' then 'cremation' when 'DIV' then 'divorce' when 'DIVORCE' then 'divorce'
    else lower(regexp_replace(trim(coalesce(p_title,'')), '\s+', ' ', 'g')) end;
$$;
revoke all on function private.normalize_family_event_title(text) from public, anon, authenticated, service_role;

create or replace function public.merge_equivalent_family_events(
  p_family_id uuid,
  p_keep_event_id uuid,
  p_duplicate_event_id uuid,
  p_actor_user_id uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_keep public.family_events%rowtype;
  v_duplicate public.family_events%rowtype;
  v_citations integer;
  v_media integer;
  v_key text;
begin
  if auth.uid() is null or auth.uid() <> p_actor_user_id then
    raise exception 'authenticated administrator session required' using errcode = '42501';
  end if;
  perform 1 from public.families f where f.id = p_family_id for update;
  if not found then raise exception 'family not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.family_memberships m where m.family_id = p_family_id
      and m.user_id = auth.uid() and m.status = 'active' and m.role = 'administrator') then
    raise exception 'active administrator required' using errcode = '42501';
  end if;
  if p_keep_event_id = p_duplicate_event_id then raise exception 'choose two different events'; end if;
  select * into v_keep from public.family_events e where e.family_id = p_family_id and e.id = p_keep_event_id for update;
  select * into v_duplicate from public.family_events e where e.family_id = p_family_id and e.id = p_duplicate_event_id for update;
  if v_keep.id is null or v_duplicate.id is null then raise exception 'event not found in this family' using errcode = 'P0002'; end if;

  if v_keep.event_type is distinct from v_duplicate.event_type
    or private.normalize_family_event_title(v_keep.title) is distinct from private.normalize_family_event_title(v_duplicate.title)
    or v_keep.description is distinct from v_duplicate.description
    or v_keep.event_date is distinct from v_duplicate.event_date
    or v_keep.event_date_end is distinct from v_duplicate.event_date_end
    or v_keep.event_date_text is distinct from v_duplicate.event_date_text
    or v_keep.event_date_precision is distinct from v_duplicate.event_date_precision
    or v_keep.sensitivity is distinct from v_duplicate.sensitivity
    or v_keep.moderation_status is distinct from v_duplicate.moderation_status
    or not (
      v_keep.location_id is not distinct from v_duplicate.location_id
      or (
        nullif(regexp_replace(regexp_replace(lower(trim(coalesce(v_keep.place_text,''))), '\s*,\s*(scotland|united kingdom|uk)$', '', 'i'), '[^[:alnum:]]', '', 'g'),'')
        = nullif(regexp_replace(regexp_replace(lower(trim(coalesce(v_duplicate.place_text,''))), '\s*,\s*(scotland|united kingdom|uk)$', '', 'i'), '[^[:alnum:]]', '', 'g'),'')
        and nullif(trim(coalesce(v_keep.place_text,'')),'') is not null
      )
    ) then
    raise exception 'events contain conflicting details; preserve both and review them manually' using errcode = '23514';
  end if;
  if not exists (select 1 from public.family_event_people ep where ep.family_id=p_family_id and ep.event_id=p_keep_event_id) then
    raise exception 'events have no person links; safe merge cannot be established' using errcode = '23514';
  end if;
  if exists (
    (select ep.family_member_id,ep.role from public.family_event_people ep where ep.family_id=p_family_id and ep.event_id=p_keep_event_id
     except select ep.family_member_id,ep.role from public.family_event_people ep where ep.family_id=p_family_id and ep.event_id=p_duplicate_event_id)
    union all
    (select ep.family_member_id,ep.role from public.family_event_people ep where ep.family_id=p_family_id and ep.event_id=p_duplicate_event_id
     except select ep.family_member_id,ep.role from public.family_event_people ep where ep.family_id=p_family_id and ep.event_id=p_keep_event_id)
  ) then raise exception 'events have different person links; preserve both and review them manually' using errcode = '23514'; end if;

  select count(*) into v_citations from public.family_source_citations where family_id=p_family_id and event_id=p_duplicate_event_id;
  update public.family_source_citations set event_id=p_keep_event_id where family_id=p_family_id and event_id=p_duplicate_event_id;
  insert into public.family_media_events(family_id,media_id,event_id,created_at)
    select family_id,media_id,p_keep_event_id,created_at from public.family_media_events
    where family_id=p_family_id and event_id=p_duplicate_event_id on conflict (media_id,event_id) do nothing;
  get diagnostics v_media = row_count;
  delete from public.family_media_events where family_id=p_family_id and event_id=p_duplicate_event_id;
  delete from public.family_event_people where family_id=p_family_id and event_id=p_duplicate_event_id;

  -- Keep rollback manifests correct: remove only the duplicate ID. The surviving
  -- event remains owned by whichever import originally created it.
  update public.family_imports i set summary=jsonb_set(coalesce(i.summary,'{}'::jsonb),'{created_events}',
    coalesce((select jsonb_agg(x.value order by x.ordinality) from jsonb_array_elements(coalesce(i.summary->'created_events','[]'::jsonb)) with ordinality x(value,ordinality)
      where x.value <> to_jsonb(p_duplicate_event_id::text)), '[]'::jsonb), true)
  where i.family_id=p_family_id and i.status='committed' and coalesce(i.summary->'created_events','[]'::jsonb) @> jsonb_build_array(p_duplicate_event_id::text);

  delete from public.family_events where family_id=p_family_id and id=p_duplicate_event_id;
  v_key := 'duplicate_event:' || array_to_string(array(select x::text from unnest(array[p_keep_event_id,p_duplicate_event_id]) x order by x::text), ':');
  insert into public.family_record_review_decisions(family_id,issue_key,issue_type,entity_ids,resolution,resolution_note,reviewed_by)
  values (p_family_id,v_key,'duplicate_event',array[p_keep_event_id,p_duplicate_event_id],'merged_events','Merged after confirming matching event details and person links; source citations retained.',p_actor_user_id)
  on conflict (family_id,issue_key) do update set entity_ids=excluded.entity_ids,resolution='merged_events',resolution_note=excluded.resolution_note,reviewed_by=excluded.reviewed_by,reviewed_at=now();
  insert into public.family_activity_logs(family_id,actor_user_id,action,entity_type,entity_id)
  values (p_family_id,p_actor_user_id,'merged_equivalent_events','family_events',p_keep_event_id);
  return jsonb_build_object('kept_event_id',p_keep_event_id,'removed_duplicate_event_id',p_duplicate_event_id,'citations_preserved',v_citations,'media_links_transferred',v_media);
end;
$$;

revoke all on function public.merge_equivalent_family_events(uuid,uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.merge_equivalent_family_events(uuid,uuid,uuid,uuid) to authenticated;
comment on function public.merge_equivalent_family_events(uuid,uuid,uuid,uuid) is 'Administrator-only strict duplicate event merge. Revalidates matching details and people, preserves all citations, transfers media links, and updates GEDCOM rollback manifests.';
