-- Keep the committed source baseline in the normalized shape used by preview comparisons.
create or replace function public.repair_archive_sync_source_baseline(
  p_source_sha256 text,
  p_records jsonb,
  p_actor_user_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_family constant uuid := '1180ac22-d2be-47ae-9e23-912b2202a84b';
  v_import uuid;
  v_expected integer;
  v_updated integer := 0;
  v_item jsonb;
  v_rows integer;
begin
  if p_source_sha256 !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_records) <> 'array' then
    raise exception 'Invalid archive source baseline';
  end if;
  if not exists (
    select 1 from public.family_memberships
    where family_id = v_family and user_id = p_actor_user_id and status = 'active' and role = 'administrator'
  ) then raise exception 'Active administrator membership required'; end if;
  select id into v_import from public.family_imports
  where family_id = v_family and file_sha256 = p_source_sha256 and status = 'committed'
    and source_filename = 'Todd family tree.ged'
  order by created_at desc limit 1;
  if v_import is null then raise exception 'Committed source revision not found'; end if;
  select count(*) into v_expected from public.family_import_records where family_id = v_family and import_id = v_import;
  if jsonb_array_length(p_records) <> v_expected then raise exception 'Source record count mismatch'; end if;
  if (select count(distinct (value->>'record_type') || ':' || (value->>'original_xref')) from jsonb_array_elements(p_records)) <> v_expected then
    raise exception 'Duplicate source record identity';
  end if;
  for v_item in select value from jsonb_array_elements(p_records) loop
    if coalesce(v_item->>'record_type','') not in ('INDI','FAM','SOUR','OBJE','NOTE','REPO')
      or coalesce(v_item->>'original_xref','') !~ '^@[^@[:space:]]{1,64}@$'
      or jsonb_typeof(v_item->'raw_record') <> 'object' then raise exception 'Invalid source record baseline'; end if;
    update public.family_import_records set raw_record = v_item->'raw_record'
    where family_id = v_family and import_id = v_import
      and record_type = v_item->>'record_type' and original_xref = v_item->>'original_xref';
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then raise exception 'Source record identity mismatch'; end if;
    v_updated := v_updated + v_rows;
  end loop;
  return jsonb_build_object('records_updated', v_updated);
end;
$$;
revoke all on function public.repair_archive_sync_source_baseline(text,jsonb,uuid) from public, anon, authenticated, service_role;
grant execute on function public.repair_archive_sync_source_baseline(text,jsonb,uuid) to service_role;
