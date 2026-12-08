-- Dynamic, append-only GEDCOM synchronization. Existing member status and media links
-- are deliberately outside the synchronizer's writable field set.
grant select (family_id,event_id,family_member_id,role) on public.family_event_people to service_role;
grant select (family_id,id,title,citation,repository) on public.family_sources to service_role;
alter table public.family_archive_sync_mappings alter column local_person_id drop not null;

create or replace function public.apply_archive_gedcom_revision_v2(p_plan jsonb, p_actor_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_family constant uuid := '1180ac22-d2be-47ae-9e23-912b2202a84b';
  v_sha text := p_plan->>'source_sha256';
  v_previous public.family_imports%rowtype;
  v_import uuid;
  v_item jsonb;
  v_member uuid;
  v_other uuid;
  v_event uuid;
  v_location uuid;
  v_source_id uuid;
  v_xref text;
  v_field text;
  v_person public.family_members%rowtype;
  v_event_row public.family_events%rowtype;
  v_old jsonb;
  v_next jsonb;
  v_current jsonb;
  v_rows integer;
  v_new_profiles integer := 0;
  v_updated_fields integer := 0;
  v_preserved_fields integer := 0;
  v_new_relationships integer := 0;
  v_new_events integer := 0;
  v_updated_events integer := 0;
  v_new_locations integer := 0;
  v_people integer;
  v_records integer;
  v_map jsonb := coalesce(p_plan->'identity_map','{}'::jsonb);
  v_source_ids jsonb := '{}'::jsonb;
  v_cit jsonb;
begin
  if jsonb_typeof(p_plan)<>'object' or v_sha !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(p_plan->'people')<>'array' or jsonb_typeof(p_plan->'records')<>'array'
    or jsonb_typeof(p_plan->'relationships')<>'array' or jsonb_typeof(v_map)<>'object' then
    raise exception 'Invalid dynamic GEDCOM apply plan';
  end if;
  if not exists(select 1 from public.family_memberships where family_id=v_family and user_id=p_actor_user_id and status='active' and role='administrator') then
    raise exception 'Active administrator membership required';
  end if;
  select * into v_previous from public.family_imports where family_id=v_family and status='committed'
    and source_filename='Todd family tree.ged' and coalesce((summary->>'source_authoritative')::boolean,false)
    order by created_at desc limit 1;
  if not found then raise exception 'Authoritative GEDCOM revision missing'; end if;
  if exists(select 1 from jsonb_object_keys(v_map) k where k !~ '^@[^@[:space:]]{1,64}@$') then raise exception 'Invalid source identity'; end if;
  if (select count(*) from jsonb_object_keys(v_map))<>(select count(distinct value->>'xref') from jsonb_array_elements(p_plan->'people')) then
    raise exception 'Identity map does not cover the complete source';
  end if;
  if exists(select 1 from jsonb_array_elements(p_plan->'people') p where v_map->>(p->>'xref') is null) then raise exception 'A source person has no verified identity'; end if;

  select id into v_import from public.family_imports where family_id=v_family and file_sha256=v_sha;
  if v_import is not null then return jsonb_build_object('status','already_imported','import_id',v_import,'deletions',0); end if;

  select count(*) into v_people from jsonb_array_elements(p_plan->'people');
  select count(*) into v_records from jsonb_array_elements(p_plan->'records');
  insert into public.family_imports(family_id,format,source_filename,file_sha256,status,total_records,valid_records,
    error_count,duplicate_count,initiated_by,previewed_at,committed_at,summary)
  values(v_family,'gedcom','Todd family tree.ged',v_sha,'committed',v_records,v_records,0,0,p_actor_user_id,now(),now(),
    jsonb_build_object('source_authoritative',true,'source_branch','todd','source_filename','Todd family tree.ged',
      'source_sha256',v_sha,'source_people_count',v_people,'synchronized_people_count',v_people,
      'sync_kind','dynamic_append_only_revision','previous_import_id',v_previous.id,'resolved_person_xrefs',v_map,
      'deletions',0)) returning id into v_import;

  -- New profiles are always initialized as status unknown. Administrator-entered status is never sourced from GEDCOM.
  for v_item in select value from jsonb_array_elements(p_plan->'people') loop
    v_xref := v_item->>'xref'; v_member := (v_map->>v_xref)::uuid;
    if not exists(select 1 from public.family_members where family_id=v_family and id=v_member) then
      if not coalesce((v_item->>'is_new')::boolean,false) then raise exception 'Mapped hosted profile is missing'; end if;
      insert into public.family_members(id,family_id,given_names,surname,maiden_or_previous_names,alternate_names,biography,
        birth_date,birth_date_end,birth_date_text,birth_date_precision,death_date,death_date_end,death_date_text,death_date_precision,
        living_status,sensitivity,moderation_status,created_by)
      values(v_member,v_family,coalesce(v_item->'values'->>'given_names',''),coalesce(v_item->'values'->>'surname',''),
        coalesce(array(select jsonb_array_elements_text(v_item->'values'->'maiden_or_previous_names')),'{}'),
        coalesce(array(select jsonb_array_elements_text(v_item->'values'->'alternate_names')),'{}'),
        coalesce(v_item->'values'->>'biography',''),nullif(v_item->'values'->>'birth_date','')::date,
        nullif(v_item->'values'->>'birth_date_end','')::date,v_item->'values'->>'birth_date_text',coalesce(v_item->'values'->>'birth_date_precision','unknown'),
        nullif(v_item->'values'->>'death_date','')::date,nullif(v_item->'values'->>'death_date_end','')::date,
        v_item->'values'->>'death_date_text',coalesce(v_item->'values'->>'death_date_precision','unknown'),
        'unknown','sensitive','approved',p_actor_user_id);
      v_new_profiles := v_new_profiles + 1;
    end if;
    insert into public.family_archive_sync_mappings(source_project,source_family_id,hosted_family_id,gedcom_xref,local_person_id,hosted_person_id,gedcom_sha256)
    values('todd-family-website-local','95ab67bf-b90a-4ab2-942f-7e3bcd21249b',v_family,v_xref,
      nullif(v_item->>'local_person_id','')::uuid,v_member,v_sha)
    on conflict(source_project,source_family_id,gedcom_xref) do update set local_person_id=excluded.local_person_id,
      hosted_person_id=excluded.hosted_person_id,gedcom_sha256=excluded.gedcom_sha256,verified_at=now();
  end loop;

  -- Existing fields update only when the hosted value still equals the previous source baseline.
  for v_item in select value from jsonb_array_elements(coalesce(p_plan->'profile_updates','[]'::jsonb)) loop
    v_member := (v_item->>'member_id')::uuid;
    select * into v_person from public.family_members where family_id=v_family and id=v_member for update;
    if not found then raise exception 'Profile update target is missing'; end if;
    v_old := coalesce(v_item->'old_values','{}'::jsonb); v_next := coalesce(v_item->'next_values','{}'::jsonb);
    for v_field in select jsonb_object_keys(v_next) loop
      if v_field not in ('given_names','surname','maiden_or_previous_names','alternate_names','biography','birth_date','birth_date_end','birth_date_text','birth_date_precision','death_date','death_date_end','death_date_text','death_date_precision') then raise exception 'Unsupported GEDCOM profile field'; end if;
      v_current := to_jsonb(v_person)->v_field;
      if v_field in ('maiden_or_previous_names','alternate_names') then v_current:=coalesce(v_current,'[]'::jsonb); end if;
      if v_current is not distinct from coalesce(v_old->v_field,case when v_field in ('maiden_or_previous_names','alternate_names') then '[]'::jsonb else 'null'::jsonb end) then
        if v_field in ('maiden_or_previous_names','alternate_names') then
          execute format('update public.family_members set %I=coalesce(array(select jsonb_array_elements_text($1)),''{}'') where family_id=$2 and id=$3',v_field) using coalesce(v_next->v_field,'[]'::jsonb),v_family,v_member;
        elsif v_field in ('birth_date','birth_date_end','death_date','death_date_end') then
          execute format('update public.family_members set %I=nullif($1,'''')::date where family_id=$2 and id=$3',v_field) using v_next->>v_field,v_family,v_member;
        else execute format('update public.family_members set %I=$1 where family_id=$2 and id=$3',v_field) using v_next->>v_field,v_family,v_member; end if;
        get diagnostics v_rows=row_count; v_updated_fields:=v_updated_fields+v_rows;
        select * into v_person from public.family_members where family_id=v_family and id=v_member;
      elsif v_current is distinct from v_next->v_field then v_preserved_fields:=v_preserved_fields+1; end if;
    end loop;
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_plan->'locations','[]'::jsonb)) loop
    insert into public.family_locations(family_id,label,place_text,sensitivity,moderation_status,created_by)
    select v_family,v_item->>'label',v_item->>'place_text','sensitive','approved',p_actor_user_id
    where not exists(select 1 from public.family_locations l where l.family_id=v_family and lower(coalesce(l.place_text,l.label))=lower(coalesce(v_item->>'place_text',v_item->>'label')));
    get diagnostics v_rows=row_count; v_new_locations:=v_new_locations+v_rows;
  end loop;
  for v_item in select value from jsonb_array_elements(coalesce(p_plan->'person_places','[]'::jsonb)) loop
    select id into v_location from public.family_locations where family_id=v_family
      and lower(coalesce(place_text,label))=lower(v_item->>'place') limit 1;
    if v_location is not null then
      if v_item->>'kind'='birth' then update public.family_members set birth_location_id=v_location
        where family_id=v_family and id=(v_item->>'person_id')::uuid and birth_location_id is null;
      elsif v_item->>'kind'='death' then update public.family_members set death_location_id=v_location
        where family_id=v_family and id=(v_item->>'person_id')::uuid and death_location_id is null;
      end if;
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_plan->'sources','[]'::jsonb)) loop
    v_xref:=v_item->>'xref'; v_source_id:=null;
    select mapped_entity_id into v_source_id from public.family_import_records where family_id=v_family
      and import_id=v_previous.id and record_type='SOUR' and original_xref=v_xref and mapped_entity_id is not null limit 1;
    if v_source_id is null then
      select id into v_source_id from public.family_sources where family_id=v_family
        and lower(title)=lower(coalesce(v_item->>'title','Untitled source')) and citation=coalesce(v_item->>'citation','') limit 1;
    end if;
    if v_source_id is null then
      insert into public.family_sources(family_id,title,citation,repository,url,source_date_text,sensitivity,created_by)
      values(v_family,coalesce(nullif(v_item->>'title',''),'Untitled source'),coalesce(v_item->>'citation',''),
        v_item->>'repository',v_item->>'url',v_item->>'source_date_text','sensitive',p_actor_user_id) returning id into v_source_id;
    end if;
    v_source_ids:=v_source_ids||jsonb_build_object(v_xref,v_source_id);
  end loop;
  for v_item in select value from jsonb_array_elements(coalesce(p_plan->'citations','[]'::jsonb)) loop
    v_source_id:=(v_source_ids->>(v_item->>'source_xref'))::uuid;
    v_member:=nullif(v_item->>'family_member_id','')::uuid;
    if v_source_id is not null and v_member is not null
      and exists(select 1 from public.family_members where family_id=v_family and id=v_member)
      and not exists(select 1 from public.family_source_citations c where c.family_id=v_family and c.source_id=v_source_id
        and c.family_member_id=v_member and c.citation_detail=coalesce(v_item->>'citation_detail','')) then
      insert into public.family_source_citations(family_id,source_id,family_member_id,citation_detail)
      values(v_family,v_source_id,v_member,coalesce(v_item->>'citation_detail',''));
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(p_plan->'relationships') loop
    v_member := (v_item->>'person_1_id')::uuid; v_other := (v_item->>'person_2_id')::uuid;
    if not exists(select 1 from public.family_members where family_id=v_family and id=v_member)
      or not exists(select 1 from public.family_members where family_id=v_family and id=v_other) then raise exception 'Relationship references an unknown profile'; end if;
    if not exists(select 1 from public.family_relationships r where r.family_id=v_family and r.moderation_status='approved'
      and r.relationship_type=v_item->>'relationship_type'
      and ((r.person_1_id=v_member and r.person_2_id=v_other) or (v_item->>'relationship_type'='spouse' and r.person_1_id=v_other and r.person_2_id=v_member))) then
      insert into public.family_relationships(family_id,person_1_id,person_2_id,relationship_type,confidence,sensitivity,moderation_status,created_by)
      values(v_family,v_member,v_other,v_item->>'relationship_type','known','sensitive','approved',p_actor_user_id);
      v_new_relationships:=v_new_relationships+1;
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_plan->'event_updates','[]'::jsonb)) loop
    select * into v_event_row from public.family_events where family_id=v_family and id=(v_item->>'event_id')::uuid for update;
    if not found then raise exception 'Event update target is missing'; end if;
    v_old:=coalesce(v_item->'old_values','{}'::jsonb);v_next:=coalesce(v_item->'next_values','{}'::jsonb);
    for v_field in select jsonb_object_keys(v_next) loop
      if v_field not in ('event_type','title','description','event_date','event_date_end','event_date_text','event_date_precision','place_text') then raise exception 'Unsupported GEDCOM event field'; end if;
      v_current:=to_jsonb(v_event_row)->v_field;
      if v_current is not distinct from coalesce(v_old->v_field,'null'::jsonb) then
        if v_field in ('event_date','event_date_end') then execute format('update public.family_events set %I=nullif($1,'''')::date where family_id=$2 and id=$3',v_field) using v_next->>v_field,v_family,v_event_row.id;
        else execute format('update public.family_events set %I=$1 where family_id=$2 and id=$3',v_field) using v_next->>v_field,v_family,v_event_row.id; end if;
        get diagnostics v_rows=row_count;v_updated_events:=v_updated_events+v_rows;
        select * into v_event_row from public.family_events where family_id=v_family and id=v_event_row.id;
      end if;
    end loop;
  end loop;
  for v_item in select value from jsonb_array_elements(coalesce(p_plan->'events','[]'::jsonb)) loop
    v_member := nullif(v_item->>'person_1_id','')::uuid; v_other := nullif(v_item->>'person_2_id','')::uuid;
    select e.id into v_event from public.family_events e where e.family_id=v_family and e.event_type=v_item->>'event_type'
      and (e.event_type in ('birth','death','marriage','divorce','partnership') or e.title=coalesce(v_item->>'title',initcap(v_item->>'event_type')))
      and exists(select 1 from public.family_event_people ep where ep.family_id=v_family and ep.event_id=e.id and ep.family_member_id=v_member)
      and (v_other is null or exists(select 1 from public.family_event_people ep where ep.family_id=v_family and ep.event_id=e.id and ep.family_member_id=v_other)) limit 1;
    if v_event is null then
      insert into public.family_events(family_id,event_type,title,description,event_date,event_date_end,event_date_text,event_date_precision,place_text,sensitivity,moderation_status,created_by)
      values(v_family,v_item->>'event_type',coalesce(v_item->>'title',initcap(v_item->>'event_type')),coalesce(v_item->>'description',''),
        nullif(v_item->>'event_date','')::date,nullif(v_item->>'event_date_end','')::date,v_item->>'event_date_text',coalesce(v_item->>'event_date_precision','unknown'),
        v_item->>'place_text','sensitive','approved',p_actor_user_id) returning id into v_event;
      v_new_events:=v_new_events+1;
    end if;
    if v_member is not null then insert into public.family_event_people(family_id,event_id,family_member_id,role) values(v_family,v_event,v_member,coalesce(v_item->>'role','participant')) on conflict do nothing; end if;
    if v_other is not null then insert into public.family_event_people(family_id,event_id,family_member_id,role) values(v_family,v_event,v_other,'participant') on conflict do nothing; end if;
    for v_cit in select value from jsonb_array_elements(coalesce(v_item->'sources','[]'::jsonb)) loop
      v_source_id:=(v_source_ids->>(v_cit #>> '{}'))::uuid;
      if v_source_id is not null and not exists(select 1 from public.family_source_citations c where c.family_id=v_family and c.source_id=v_source_id and c.event_id=v_event) then
        insert into public.family_source_citations(family_id,source_id,event_id,citation_detail) values(v_family,v_source_id,v_event,'');
      end if;
    end loop;
  end loop;

  for v_item in select value from jsonb_array_elements(p_plan->'records') loop
    if coalesce(v_item->>'record_type','') not in ('INDI','FAM','SOUR','OBJE','NOTE','REPO') or coalesce(v_item->>'original_xref','')='' or jsonb_typeof(v_item->'raw_record')<>'object' then raise exception 'Source record validation failed'; end if;
    v_member:=case when v_item->>'record_type'='INDI' then (v_map->>(v_item->>'original_xref'))::uuid else null end;
    v_source_id:=case when v_item->>'record_type'='SOUR' then (v_source_ids->>(v_item->>'original_xref'))::uuid else null end;
    insert into public.family_import_records(family_id,import_id,record_type,original_xref,raw_record,validation_state,validation_errors,mapped_entity_type,mapped_entity_id)
    values(v_family,v_import,v_item->>'record_type',v_item->>'original_xref',v_item->'raw_record','valid','[]'::jsonb,
      case when v_member is not null then 'family_member' when v_source_id is not null then 'family_source' end,coalesce(v_member,v_source_id));
  end loop;
  return jsonb_build_object('status','complete','import_id',v_import,'people',v_people,'new_profiles',v_new_profiles,
    'fields_updated',v_updated_fields,'conflicting_fields_preserved',v_preserved_fields,'relationships_added',v_new_relationships,
    'events_added',v_new_events,'events_linked',v_updated_events,'locations_added',v_new_locations,'deletions',0);
end; $$;
revoke all on function public.apply_archive_gedcom_revision_v2(jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.apply_archive_gedcom_revision_v2(jsonb,uuid) to service_role;
