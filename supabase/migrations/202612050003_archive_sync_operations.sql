-- Limited read access for the loopback synchronizer and append-only run ledger.
grant select (family_id, id, event_type, title, event_date, event_date_text)
  on public.family_events to service_role;
grant select (family_id, id, label) on public.family_locations to service_role;
grant select (family_id, id, checksum_sha256, media_kind, title, description, historical_story,
  file_size_bytes, captured_date, captured_date_text, captured_date_precision, original_filename,
  archive_relative_path, thumbnail_object_path, album_id) on public.family_media_references to service_role;
grant select (family_id, media_id, family_member_id, role) on public.family_media_people to service_role;
grant select (family_id, media_id, event_id) on public.family_media_events to service_role;
grant select (family_id, id, title, description, sensitivity) on public.family_media_albums to service_role;
grant select (family_id, media_id, tag_text, tag_kind, candidate_family_member_ids,
  matched_family_member_id, candidate_event_ids, matched_event_id, candidate_location_ids,
  matched_location_id, review_status, reviewed_at) on public.family_media_tag_reviews to service_role;
grant select (family_id, family_member_id, media_id) on public.family_member_profile_media to service_role;

create table public.family_archive_sync_runs (
  id uuid primary key default gen_random_uuid(),
  source_project text not null check (source_project = 'todd-family-website-local'),
  source_family_id uuid not null,
  hosted_family_id uuid not null check (hosted_family_id = '1180ac22-d2be-47ae-9e23-912b2202a84b'),
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null check (status in ('complete')),
  counts jsonb not null default '{}'::jsonb,
  completed_at timestamptz not null default now()
);
alter table public.family_archive_sync_runs enable row level security;
revoke all on public.family_archive_sync_runs from public, anon, authenticated, service_role;
grant select, insert on public.family_archive_sync_runs to service_role;

create or replace function public.link_archive_profile_photo(
  p_member_id uuid, p_media_id uuid, p_actor_user_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_family_id constant uuid := '1180ac22-d2be-47ae-9e23-912b2202a84b';
begin
  if not exists(select 1 from public.family_memberships where family_id=v_family_id
    and user_id=p_actor_user_id and role='administrator' and status='active') then
    raise exception 'Active administrator membership required';
  end if;
  if not exists(select 1 from public.family_members where family_id=v_family_id and id=p_member_id)
    or not exists(select 1 from public.family_media_references where family_id=v_family_id and id=p_media_id) then
    raise exception 'Profile photo target is outside the hosted family';
  end if;
  insert into public.family_member_profile_media(family_id,family_member_id,media_id,updated_by)
  values(v_family_id,p_member_id,p_media_id,p_actor_user_id)
  on conflict(family_id,family_member_id) do nothing;
  return jsonb_build_object('status','linked_or_preserved');
end; $$;
revoke all on function public.link_archive_profile_photo(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.link_archive_profile_photo(uuid,uuid,uuid) to service_role;

create or replace function public.record_archive_sync_run(
  p_source_family_id uuid, p_source_sha256 text, p_counts jsonb, p_actor_user_id uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_family_id constant uuid := '1180ac22-d2be-47ae-9e23-912b2202a84b';
begin
  if p_source_sha256 !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_counts)<>'object'
    or not exists(select 1 from public.family_memberships where family_id=v_family_id
      and user_id=p_actor_user_id and role='administrator' and status='active') then
    raise exception 'Invalid sync summary or active administrator membership required';
  end if;
  insert into public.family_archive_sync_runs(source_project,source_family_id,hosted_family_id,source_sha256,status,counts)
  values('todd-family-website-local',p_source_family_id,v_family_id,p_source_sha256,'complete',p_counts)
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.record_archive_sync_run(uuid,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.record_archive_sync_run(uuid,text,jsonb,uuid) to service_role;
