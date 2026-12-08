-- Narrow RPCs for the dedicated archive synchronizer. No delete operation is
-- exposed. Family relationships, events, memberships and settings are read-only.
grant select (family_id, import_id, record_type, original_xref, mapped_entity_id, raw_record)
  on public.family_import_records to service_role;
grant select (id, family_id, given_names, surname, maiden_or_previous_names, alternate_names,
  biography, birth_date, birth_date_end, birth_date_text, birth_date_precision,
  death_date, death_date_end, death_date_text, death_date_precision)
  on public.family_members to service_role;
grant select (family_id, person_1_id, person_2_id, relationship_type, moderation_status)
  on public.family_relationships to service_role;
grant select (id, slug) on public.families to service_role;
grant select (family_id, user_id, role, status, created_at) on public.family_memberships to service_role;
grant select (family_id, id, checksum_sha256) on public.family_media_references to service_role;
grant select (family_id, id, title) on public.family_media_albums to service_role;
grant select (family_id, id) on public.family_events to service_role;

create or replace function public.apply_archive_gedcom_revision(
  p_source_sha256 text,
  p_records jsonb,
  p_identity_map jsonb,
  p_profile_updates jsonb,
  p_actor_user_id uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_family_id constant uuid := '1180ac22-d2be-47ae-9e23-912b2202a84b';
  v_previous public.family_imports%rowtype;
  v_import_id uuid;
  v_item jsonb;
  v_record_type text;
  v_xref text;
  v_person_id uuid;
  v_previous_map jsonb;
  v_people integer;
  v_count integer;
  v_updated_people integer := 0;
  v_updated_fields integer := 0;
  v_preserved_fields integer := 0;
  v_person_changed boolean;
  v_current public.family_members%rowtype;
  v_field text;
  v_old jsonb;
  v_next jsonb;
  v_source_value jsonb;
  v_current_value jsonb;
  v_value_text text;
  v_rows integer;
begin
  if p_source_sha256 !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_records) <> 'array'
    or jsonb_array_length(p_records) not between 1 and 5000
    or jsonb_typeof(p_identity_map) <> 'object'
    or jsonb_typeof(coalesce(p_profile_updates, '[]'::jsonb)) <> 'array' then
    raise exception 'Invalid GEDCOM revision payload';
  end if;
  if not exists (select 1 from public.family_memberships m where m.family_id=v_family_id
    and m.user_id=p_actor_user_id and m.status='active' and m.role='administrator') then
    raise exception 'Active administrator membership required';
  end if;
  select * into v_previous from public.family_imports i where i.family_id=v_family_id
    and i.status='committed' and i.source_filename='Todd family tree.ged'
    and coalesce((i.summary->>'source_authoritative')::boolean,false)
    order by i.created_at desc limit 1;
  if not found then raise exception 'Authoritative hosted GEDCOM import missing'; end if;

  select coalesce(jsonb_object_agg(r.original_xref,r.mapped_entity_id),'{}'::jsonb)
    into v_previous_map from public.family_import_records r
    where r.family_id=v_family_id and r.import_id=v_previous.id and r.record_type='INDI'
      and r.mapped_entity_id is not null;
  select count(*) into v_people from jsonb_array_elements(p_records) r(value)
    where r.value->>'record_type'='INDI';
  if v_people <> 222
    or (select count(*) from jsonb_object_keys(p_identity_map)) <> 222
    or (select count(*) from jsonb_object_keys(v_previous_map)) <> 222 then
    raise exception 'GEDCOM identity set changed; new or removed identities require review';
  end if;
  for v_xref in select jsonb_object_keys(v_previous_map) loop
    if p_identity_map->>v_xref is distinct from v_previous_map->>v_xref then
      raise exception 'GEDCOM identity mapping changed; review required';
    end if;
  end loop;
  if exists (select 1 from jsonb_object_keys(p_identity_map) k where not (v_previous_map ? k)) then
    raise exception 'GEDCOM identity mapping contains an unknown source identity';
  end if;

  select id into v_import_id from public.family_imports
    where family_id=v_family_id and file_sha256=p_source_sha256;
  if v_import_id is not null then
    return jsonb_build_object('status','already_imported','import_id',v_import_id,'people',v_people,
      'profiles_updated',0,'fields_preserved',0,'relationships_changed',0,'events_changed',0,'deletions',0);
  end if;

  v_count := jsonb_array_length(p_records);
  insert into public.family_imports(family_id,format,source_filename,file_sha256,status,total_records,
    valid_records,error_count,duplicate_count,initiated_by,previewed_at,committed_at,summary)
  values(v_family_id,'gedcom','Todd family tree.ged',p_source_sha256,'committed',v_count,
    v_count,0,0,p_actor_user_id,now(),now(),jsonb_build_object(
      'source_authoritative',true,'source_branch','todd','source_filename','Todd family tree.ged',
      'source_sha256',p_source_sha256,'source_people_count',v_people,
      'synchronized_people_count',v_people,'sync_kind','archive_append_only_revision',
      'previous_import_id',v_previous.id,'stable_xref_matches',p_identity_map,
      'resolved_person_xrefs',p_identity_map,'created_members','[]'::jsonb,
      'created_relationships','[]'::jsonb,'created_events','[]'::jsonb)) returning id into v_import_id;

  for v_item in select value from jsonb_array_elements(p_records) loop
    v_record_type := v_item->>'record_type'; v_xref := v_item->>'original_xref';
    if v_record_type not in ('INDI','FAM','SOUR','OBJE','NOTE')
      or coalesce(v_xref,'')='' or jsonb_typeof(v_item->'raw_record')<>'object' then
      raise exception 'GEDCOM record validation failed';
    end if;
    v_person_id := null;
    if v_record_type='INDI' then
      if p_identity_map->>v_xref is null then raise exception 'GEDCOM profile mapping missing'; end if;
      v_person_id := (p_identity_map->>v_xref)::uuid;
      if not exists(select 1 from public.family_members m where m.family_id=v_family_id and m.id=v_person_id) then
        raise exception 'Mapped hosted profile is missing';
      end if;
    end if;
    insert into public.family_import_records(family_id,import_id,record_type,original_xref,raw_record,
      duplicate_fingerprint,validation_state,validation_errors,mapped_entity_type,mapped_entity_id)
    values(v_family_id,v_import_id,v_record_type,v_xref,v_item->'raw_record',
      v_item->>'duplicate_fingerprint','valid','[]'::jsonb,
      case when v_person_id is not null then 'family_member' else null end,v_person_id);
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_profile_updates,'[]'::jsonb)) loop
    v_xref := v_item->>'xref'; v_person_id := (v_item->>'member_id')::uuid;
    v_old := coalesce(v_item->'old_values','{}'::jsonb); v_next := coalesce(v_item->'next_values','{}'::jsonb);
    if p_identity_map->>v_xref is distinct from v_person_id::text then raise exception 'Profile update is outside the verified identity map'; end if;
    select * into v_current from public.family_members where family_id=v_family_id and id=v_person_id for update;
    if not found then raise exception 'Target profile is missing'; end if;
    v_person_changed := false;
    for v_field in select jsonb_object_keys(v_next) loop
      if v_field not in ('given_names','surname','maiden_or_previous_names','alternate_names','biography',
        'birth_date','birth_date_end','birth_date_text','birth_date_precision',
        'death_date','death_date_end','death_date_text','death_date_precision') then
        raise exception 'Unsupported profile field in GEDCOM update';
      end if;
      v_source_value := v_old->v_field; v_value_text := v_next->>v_field;
      v_current_value := to_jsonb(v_current)->v_field;
      if v_field in ('maiden_or_previous_names','alternate_names') then
        v_current_value := coalesce(v_current_value,'[]'::jsonb);
        v_source_value := coalesce(v_source_value,'[]'::jsonb);
      end if;
      if v_current_value is not distinct from v_source_value then
        if v_field in ('maiden_or_previous_names','alternate_names') then
          execute format('update public.family_members set %I = coalesce(array(select jsonb_array_elements_text($1)), ''{}'') where family_id=$2 and id=$3',v_field)
            using coalesce(v_next->v_field,'[]'::jsonb),v_family_id,v_person_id;
        elsif v_field in ('birth_date','birth_date_end','death_date','death_date_end') then
          execute format('update public.family_members set %I = nullif($1, '''')::date where family_id=$2 and id=$3',v_field)
            using v_value_text,v_family_id,v_person_id;
        else
          execute format('update public.family_members set %I = $1 where family_id=$2 and id=$3',v_field)
            using v_value_text,v_family_id,v_person_id;
        end if;
        get diagnostics v_rows=row_count;
        if v_rows>0 then v_updated_fields:=v_updated_fields+1; v_person_changed:=true; end if;
      elsif v_current_value is distinct from v_next->v_field then
        v_preserved_fields:=v_preserved_fields+1;
      end if;
    end loop;
    if v_person_changed then v_updated_people:=v_updated_people+1; end if;
  end loop;
  return jsonb_build_object('status','complete','import_id',v_import_id,'people',v_people,
    'profiles_updated',v_updated_people,'fields_updated',v_updated_fields,
    'conflicting_fields_preserved',v_preserved_fields,'relationships_changed',0,'events_changed',0,'deletions',0);
end;
$$;
revoke all on function public.apply_archive_gedcom_revision(text,jsonb,jsonb,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.apply_archive_gedcom_revision(text,jsonb,jsonb,jsonb,uuid) to service_role;

create or replace function public.finalize_archive_sync_media(p_item jsonb, p_actor_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_family_id constant uuid := '1180ac22-d2be-47ae-9e23-912b2202a84b';
  v_media_id uuid := (p_item->>'id')::uuid;
  v_media public.family_media_references%rowtype;
  v_person jsonb;
  v_tag jsonb;
  v_event jsonb;
  v_dup boolean;
begin
  if not exists (select 1 from public.family_memberships m where m.family_id=v_family_id
    and m.user_id=p_actor_user_id and m.status='active' and m.role='administrator') then
    raise exception 'Active administrator membership required';
  end if;
  if p_item->>'family_id' <> v_family_id::text
    or p_item->>'bucket_id' <> 'family-archive-private'
    or p_item->>'media_kind' not in ('photo','video')
    or p_item->>'checksum_sha256' !~ '^[0-9a-f]{64}$'
    or (p_item->>'file_size_bytes')::bigint < 0 then raise exception 'Invalid media metadata'; end if;
  if p_item->>'media_kind'='video' and (p_item->>'file_size_bytes')::bigint > 15728640 then
    raise exception 'Video exceeds the 15 MiB private storage limit'; end if;
  select exists(select 1 from public.family_media_references where family_id=v_family_id
    and checksum_sha256=p_item->>'checksum_sha256') into v_dup;
  if v_dup then return jsonb_build_object('status','duplicate','id',v_media_id); end if;
  insert into public.family_media_references(id,family_id,bucket_id,object_path,media_kind,title,description,
    file_size_bytes,captured_date,captured_date_text,captured_date_precision,sensitivity,checksum_sha256,created_by,
    historical_story,location_id,original_filename,archive_relative_path,thumbnail_object_path,album_id)
  values(v_media_id,v_family_id,'family-archive-private',p_item->>'object_path',p_item->>'media_kind',
    p_item->>'title',coalesce(p_item->>'description',''),(p_item->>'file_size_bytes')::bigint,
    nullif(p_item->>'captured_date','')::date,p_item->>'captured_date_text',coalesce(p_item->>'captured_date_precision','unknown'),
    'sensitive',p_item->>'checksum_sha256',p_actor_user_id,coalesce(p_item->>'historical_story',''),
    nullif(p_item->>'location_id','')::uuid,p_item->>'original_filename',p_item->>'archive_relative_path',
    p_item->>'thumbnail_object_path',nullif(p_item->>'album_id','')::uuid);
  for v_person in select value from jsonb_array_elements(coalesce(p_item->'people','[]'::jsonb)) loop
    if not exists(select 1 from public.family_members where family_id=v_family_id and id=(v_person->>'hosted_person_id')::uuid) then raise exception 'Media person link is outside the hosted family'; end if;
    insert into public.family_media_people(family_id,media_id,family_member_id,role)
    values(v_family_id,v_media_id,(v_person->>'hosted_person_id')::uuid,coalesce(v_person->>'role','depicted')) on conflict do nothing;
  end loop;
  for v_event in select value from jsonb_array_elements(coalesce(p_item->'events','[]'::jsonb)) loop
    if not exists(select 1 from public.family_events where family_id=v_family_id and id=(v_event->>'hosted_event_id')::uuid) then raise exception 'Media event link is outside the hosted family'; end if;
    insert into public.family_media_events(family_id,media_id,event_id) values(v_family_id,v_media_id,(v_event->>'hosted_event_id')::uuid) on conflict do nothing;
  end loop;
  if coalesce(p_item->'tags','[]'::jsonb) <> '[]'::jsonb then
    for v_tag in select value from jsonb_array_elements(p_item->'tags') loop
      insert into public.family_media_tag_reviews(family_id,media_id,tag_text,tag_kind,
        candidate_family_member_ids,matched_family_member_id,candidate_event_ids,matched_event_id,
        candidate_location_ids,matched_location_id,review_status,reviewed_at)
      values(v_family_id,v_media_id,v_tag->>'tag_text',coalesce(v_tag->>'tag_kind','unknown'),
        coalesce(array(select jsonb_array_elements_text(v_tag->'candidate_hosted_person_ids')::uuid),'{}'),
        nullif(v_tag->>'matched_hosted_person_id','')::uuid,
        coalesce(array(select jsonb_array_elements_text(v_tag->'candidate_event_ids')::uuid),'{}'),
        nullif(v_tag->>'matched_event_id','')::uuid,
        coalesce(array(select jsonb_array_elements_text(v_tag->'candidate_location_ids')::uuid),'{}'),
        nullif(v_tag->>'matched_location_id','')::uuid,
        coalesce(v_tag->>'review_status','needs_review'),nullif(v_tag->>'reviewed_at','')::timestamptz);
    end loop;
  end if;
  return jsonb_build_object('status','complete','id',v_media_id);
end;
$$;
revoke all on function public.finalize_archive_sync_media(jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.finalize_archive_sync_media(jsonb,uuid) to service_role;
