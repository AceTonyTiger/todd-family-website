-- Phase 3 GEDCOM import pipeline. Additive only; do not apply remotely without
-- owner review. All writes are restricted to server-side service_role RPCs.
alter table public.family_import_records
  add column if not exists duplicate_candidate_member_ids uuid[] not null default '{}';

create unique index if not exists family_imports_family_file_hash
  on public.family_imports(family_id, file_sha256)
  where file_sha256 is not null;

create or replace function public.stage_gedcom_import(
  p_family_id uuid,
  p_source_filename text,
  p_file_sha256 text,
  p_records jsonb,
  p_summary jsonb,
  p_actor_user_id uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_import_id uuid;
  v_existing_status text;
  v_valid integer := 0;
  v_errors integer := 0;
  v_duplicates integer := 0;
  v_item jsonb;
  v_candidates uuid[];
  v_state text;
  v_record_id uuid;
begin
  if not exists (
    select 1 from public.family_memberships m
    where m.family_id = p_family_id and m.user_id = p_actor_user_id
      and m.status = 'active' and m.role = 'administrator'
  ) then raise exception 'active administrator required'; end if;
  if p_source_filename is null or length(p_source_filename) not between 1 and 255 then raise exception 'invalid file name'; end if;
  if p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'invalid file hash'; end if;
  if jsonb_typeof(p_records) <> 'array' or jsonb_array_length(p_records) > 20000 then raise exception 'invalid or oversized record list'; end if;

  select i.id, i.status into v_import_id, v_existing_status
  from public.family_imports i where i.family_id = p_family_id and i.file_sha256 = p_file_sha256;
  if v_import_id is not null then
    return jsonb_build_object('import_id', v_import_id, 'duplicate_file', true, 'status', v_existing_status);
  end if;

  if jsonb_array_length(p_records) = 0 then raise exception 'no importable GEDCOM records'; end if;

  insert into public.family_imports(family_id, format, source_filename, file_sha256, status,
    total_records, initiated_by, previewed_at, summary)
  values (p_family_id, 'gedcom', p_source_filename, p_file_sha256, 'preview',
    jsonb_array_length(p_records), p_actor_user_id, now(), coalesce(p_summary, '{}'::jsonb))
  returning id into v_import_id;

  for v_item in select value from jsonb_array_elements(p_records) loop
    if v_item->>'record_type' not in ('INDI','FAM','NOTE','SOUR','OBJE','EVEN','other')
      or coalesce(v_item->>'original_xref','') = ''
      or jsonb_typeof(v_item->'raw_record') <> 'object' then
      raise exception 'invalid staged record';
    end if;
    v_candidates := '{}';
    if v_item->>'record_type' = 'INDI'
       and coalesce(v_item->'raw_record'->>'given_names','') <> '' then
      select coalesce(array_agg(p.id order by p.id), '{}') into v_candidates
      from public.family_members p
      where p.family_id = p_family_id
        and lower(regexp_replace(trim(p.given_names), '\s+', ' ', 'g')) =
            lower(regexp_replace(trim(v_item->'raw_record'->>'given_names'), '\s+', ' ', 'g'))
        and lower(regexp_replace(trim(p.surname), '\s+', ' ', 'g')) =
            lower(regexp_replace(trim(coalesce(v_item->'raw_record'->>'surname','')), '\s+', ' ', 'g'))
        and (p.birth_date is null or v_item->'raw_record'->>'birth_date' is null
             or left(p.birth_date::text, 4) = left(v_item->'raw_record'->>'birth_date', 4));
    end if;
    v_state := coalesce(v_item->>'validation_state', 'valid');
    if jsonb_array_length(coalesce(v_item->'validation_errors','[]'::jsonb)) > 0 then v_state := 'error'; end if;
    if cardinality(v_candidates) > 0 then v_state := 'duplicate'; v_duplicates := v_duplicates + 1; end if;
    if v_state = 'error' then v_errors := v_errors + 1; else v_valid := v_valid + 1; end if;
    insert into public.family_import_records(family_id, import_id, record_type, original_xref,
      raw_record, duplicate_fingerprint, duplicate_candidate_member_id,
      duplicate_candidate_member_ids, validation_state, validation_errors)
    values (p_family_id, v_import_id, v_item->>'record_type', v_item->>'original_xref',
      v_item->'raw_record', v_item->>'duplicate_fingerprint', v_candidates[1], v_candidates,
      v_state, coalesce(v_item->'validation_errors','[]'::jsonb))
    returning id into v_record_id;
  end loop;

  update public.family_imports set valid_records = v_valid, error_count = v_errors,
    duplicate_count = v_duplicates,
    summary = coalesce(summary, '{}'::jsonb) || jsonb_build_object('staged_records', jsonb_array_length(p_records))
    where id = v_import_id;
  return jsonb_build_object('import_id', v_import_id, 'duplicate_file', false,
    'status', 'preview', 'record_count', jsonb_array_length(p_records),
    'valid_count', v_valid, 'error_count', v_errors, 'duplicate_count', v_duplicates);
exception when unique_violation then
  select i.id, i.status into v_import_id, v_existing_status from public.family_imports i
    where i.family_id = p_family_id and i.file_sha256 = p_file_sha256;
  if v_import_id is not null then
    return jsonb_build_object('import_id', v_import_id, 'duplicate_file', true, 'status', v_existing_status);
  end if;
  raise;
end;
$$;

create or replace function public.commit_gedcom_import(
  p_import_id uuid,
  p_actor_user_id uuid,
  p_duplicate_resolutions jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_import public.family_imports%rowtype;
  v_record public.family_import_records%rowtype;
  v_item jsonb;
  v_imported_id uuid;
  v_candidate uuid;
  v_person_map jsonb := '{}'::jsonb;
  v_source_map jsonb := '{}'::jsonb;
  v_created_members jsonb := '[]'::jsonb;
  v_created_relationships jsonb := '[]'::jsonb;
  v_created_events jsonb := '[]'::jsonb;
  v_created_sources jsonb := '[]'::jsonb;
  v_created_citations jsonb := '[]'::jsonb;
  v_event_id uuid;
  v_rel_id uuid;
  v_source_id uuid;
  v_spouse text;
  v_child text;
  v_other text;
  v_target_date date;
  v_target_end date;
  v_target_type text;
  v_link_id uuid;
begin
  select * into v_import from public.family_imports where id = p_import_id for update;
  if not found then raise exception 'import not found'; end if;
  if not exists (select 1 from public.family_memberships m where m.family_id = v_import.family_id
      and m.user_id = p_actor_user_id and m.status = 'active' and m.role = 'administrator') then
    raise exception 'active administrator required';
  end if;
  if v_import.status = 'committed' then raise exception 'import already committed'; end if;
  if v_import.status = 'rolled_back' then raise exception 'rolled-back import cannot be committed'; end if;
  if v_import.error_count > 0 then raise exception 'validation errors must be resolved before commit'; end if;

  -- Import source definitions first so later citations can reference them.
  for v_record in select * from public.family_import_records where import_id = p_import_id and record_type = 'SOUR' loop
    insert into public.family_sources(family_id, title, citation, repository, sensitivity, created_by)
    values (v_import.family_id,
      coalesce(v_record.raw_record->>'title', v_record.raw_record->>'author', 'Imported source'),
      coalesce(v_record.raw_record->>'citation', v_record.raw_record->>'publication', ''),
      nullif(v_record.raw_record->>'repository',''), 'sensitive', p_actor_user_id)
    returning id into v_source_id;
    v_source_map := v_source_map || jsonb_build_object(v_record.original_xref, v_source_id);
    v_created_sources := v_created_sources || jsonb_build_array(v_source_id);
    update public.family_import_records set mapped_entity_type = 'family_source', mapped_entity_id = v_source_id,
      validation_state = 'valid' where id = v_record.id;
  end loop;

  -- Resolve or create each individual. Existing duplicates must be explicitly
  -- matched to one candidate by the administrator before this RPC can commit.
  for v_record in select * from public.family_import_records where import_id = p_import_id and record_type = 'INDI' order by original_xref loop
    if cardinality(v_record.duplicate_candidate_member_ids) > 0 then
      begin v_candidate := (p_duplicate_resolutions->>v_record.original_xref)::uuid;
      exception when others then raise exception 'duplicate resolution required for %', v_record.original_xref; end;
      if v_candidate is null then raise exception 'duplicate resolution required for %', v_record.original_xref; end if;
      if not (v_candidate = any(v_record.duplicate_candidate_member_ids)) then
        raise exception 'duplicate choice is not one of the reviewed candidates for %', v_record.original_xref;
      end if;
      v_imported_id := v_candidate;
    else
      v_target_date := nullif(v_record.raw_record->>'birth_date','')::date;
      v_target_end := nullif(v_record.raw_record->>'birth_date_end','')::date;
      insert into public.family_members(family_id, given_names, surname, maiden_or_previous_names,
        biography, birth_date, birth_date_end, birth_date_text, birth_date_precision,
        death_date, death_date_end, death_date_text, death_date_precision,
        living_status, sensitivity, moderation_status, created_by)
      values (v_import.family_id, coalesce(v_record.raw_record->>'given_names',''),
        coalesce(v_record.raw_record->>'surname',''),
        coalesce(array(select jsonb_array_elements_text(coalesce(v_record.raw_record->'previous_names','[]'::jsonb))), '{}'),
        coalesce(v_record.raw_record->>'biography',''), v_target_date, v_target_end,
        nullif(v_record.raw_record->>'birth_date_text',''), coalesce(v_record.raw_record->>'birth_date_precision','unknown'),
        nullif(v_record.raw_record->>'death_date','')::date, nullif(v_record.raw_record->>'death_date_end','')::date,
        nullif(v_record.raw_record->>'death_date_text',''), coalesce(v_record.raw_record->>'death_date_precision','unknown'),
        'unknown', 'sensitive', 'approved', p_actor_user_id)
      returning id into v_imported_id;
      v_created_members := v_created_members || jsonb_build_array(v_imported_id);
    end if;
    v_person_map := v_person_map || jsonb_build_object(v_record.original_xref, v_imported_id);
    update public.family_import_records set mapped_entity_type = 'family_member', mapped_entity_id = v_imported_id,
      validation_state = case when cardinality(duplicate_candidate_member_ids) > 0 then 'duplicate' else 'valid' end
      where id = v_record.id;
  end loop;

  -- Store person life events and citations; no local GEDCOM media path is ever
  -- copied to Storage or interpreted as an upload destination.
  for v_record in select * from public.family_import_records where import_id = p_import_id and record_type = 'INDI' order by original_xref loop
    if v_record.mapped_entity_id = any(array(select (jsonb_array_elements_text(v_created_members))::uuid)) then
      for v_item in select value from jsonb_array_elements(coalesce(v_record.raw_record->'events','[]'::jsonb)) loop
        v_target_type := case v_item->>'type'
          when 'BIRT' then 'birth' when 'DEAT' then 'death' when 'MARR' then 'marriage'
          when 'DIV' then 'divorce' when 'RESI' then 'residence' when 'EDUC' then 'education'
          when 'OCCU' then 'occupation' when 'MIL' then 'military_service' when 'MIGR' then 'migration'
          when 'EMIG' then 'migration' when 'IMMI' then 'migration' when 'BURI' then 'other'
          when 'CHR' then 'other' when 'BAPM' then 'other' when 'EVEN' then 'other' else 'other' end;
        insert into public.family_events(family_id, event_type, title, description, event_date, event_date_end,
          event_date_text, event_date_precision, place_text, sensitivity, moderation_status, created_by)
        values (v_import.family_id, v_target_type, coalesce(v_item->>'title', v_target_type),
          coalesce(v_item->>'description',''), nullif(v_item->>'date','')::date,
          nullif(v_item->>'date_end','')::date, nullif(v_item->>'date_text',''),
          coalesce(v_item->>'date_precision','unknown'), nullif(v_item->>'place',''), 'sensitive', 'approved', p_actor_user_id)
        returning id into v_event_id;
        insert into public.family_event_people(family_id, event_id, family_member_id, role)
          values (v_import.family_id, v_event_id, v_record.mapped_entity_id, 'principal');
        v_created_events := v_created_events || jsonb_build_array(v_event_id);
        for v_spouse in select jsonb_array_elements_text(coalesce(v_item->'sources','[]'::jsonb)) loop
          v_source_id := nullif(v_source_map->>v_spouse,'')::uuid;
          if v_source_id is not null then
            insert into public.family_source_citations(family_id, source_id, event_id, citation_detail)
              values (v_import.family_id, v_source_id, v_event_id, 'GEDCOM source citation') returning id into v_link_id;
            v_created_citations := v_created_citations || jsonb_build_array(v_link_id);
          end if;
        end loop;
      end loop;
      for v_spouse in select jsonb_array_elements_text(coalesce(v_record.raw_record->'sources','[]'::jsonb)) loop
        v_source_id := nullif(v_source_map->>v_spouse,'')::uuid;
        if v_source_id is not null then
          insert into public.family_source_citations(family_id, source_id, family_member_id, citation_detail)
            values (v_import.family_id, v_source_id, v_record.mapped_entity_id, 'GEDCOM source citation') returning id into v_link_id;
          v_created_citations := v_created_citations || jsonb_build_array(v_link_id);
        end if;
      end loop;
    end if;
  end loop;

  -- Family groups provide parent/child and spouse relationships, supporting
  -- multiple FAM records per person and incomplete/unknown parent sets.
  for v_record in select * from public.family_import_records where import_id = p_import_id and record_type = 'FAM' order by original_xref loop
    for v_spouse in select jsonb_array_elements_text(coalesce(v_record.raw_record->'spouses','[]'::jsonb)) loop
      v_imported_id := nullif(v_person_map->>v_spouse,'')::uuid;
      if v_imported_id is null then raise exception 'unmapped spouse %', v_spouse; end if;
      for v_other in select jsonb_array_elements_text(coalesce(v_record.raw_record->'spouses','[]'::jsonb)) loop
        v_candidate := nullif(v_person_map->>v_other,'')::uuid;
        if v_candidate is not null and v_candidate <> v_imported_id and v_imported_id < v_candidate
          and not exists (select 1 from public.family_relationships r where r.family_id=v_import.family_id
            and r.relationship_type in ('spouse','partner') and r.moderation_status='approved'
            and ((r.person_1_id=v_imported_id and r.person_2_id=v_candidate) or (r.person_1_id=v_candidate and r.person_2_id=v_imported_id))) then
          insert into public.family_relationships(family_id, person_1_id, person_2_id, relationship_type,
            confidence, start_date, start_date_text, notes, sensitivity, moderation_status, created_by)
          values (v_import.family_id, v_imported_id, v_candidate, 'spouse', 'known',
            nullif(v_record.raw_record#>>'{marriage,date}','')::date,
            nullif(v_record.raw_record#>>'{marriage,date_text}',''), 'Imported from GEDCOM family group', 'sensitive', 'approved', p_actor_user_id)
          returning id into v_rel_id;
          v_created_relationships := v_created_relationships || jsonb_build_array(v_rel_id);
        end if;
      end loop;
      for v_child in select jsonb_array_elements_text(coalesce(v_record.raw_record->'children','[]'::jsonb)) loop
        v_candidate := nullif(v_person_map->>v_child,'')::uuid;
        if v_candidate is null then raise exception 'unmapped child %', v_child; end if;
        if v_candidate <> v_imported_id and not exists (select 1 from public.family_relationships r
          where r.family_id=v_import.family_id and r.relationship_type='parent'
            and r.person_1_id=v_imported_id and r.person_2_id=v_candidate and r.moderation_status='approved') then
          insert into public.family_relationships(family_id, person_1_id, person_2_id, relationship_type,
            confidence, notes, sensitivity, moderation_status, created_by)
          values (v_import.family_id, v_imported_id, v_candidate, 'parent', 'known',
            'Imported from GEDCOM family group', 'sensitive', 'approved', p_actor_user_id)
          returning id into v_rel_id;
          v_created_relationships := v_created_relationships || jsonb_build_array(v_rel_id);
        end if;
      end loop;
    end loop;
    if jsonb_typeof(v_record.raw_record->'marriage') = 'object' then
      insert into public.family_events(family_id, event_type, title, description, event_date, event_date_end,
        event_date_text, event_date_precision, place_text, sensitivity, moderation_status, created_by)
      values (v_import.family_id, 'marriage', 'Marriage', 'Imported from GEDCOM family group',
        nullif(v_record.raw_record#>>'{marriage,date}','')::date,
        nullif(v_record.raw_record#>>'{marriage,date_end}','')::date,
        nullif(v_record.raw_record#>>'{marriage,date_text}',''),
        coalesce(v_record.raw_record#>>'{marriage,date_precision}','unknown'),
        nullif(v_record.raw_record#>>'{marriage,place}',''), 'sensitive', 'approved', p_actor_user_id)
      returning id into v_event_id;
      v_created_events := v_created_events || jsonb_build_array(v_event_id);
      for v_spouse in select jsonb_array_elements_text(coalesce(v_record.raw_record->'spouses','[]'::jsonb)) loop
        v_imported_id := nullif(v_person_map->>v_spouse,'')::uuid;
        if v_imported_id is not null then insert into public.family_event_people(family_id,event_id,family_member_id,role) values(v_import.family_id,v_event_id,v_imported_id,'spouse'); end if;
      end loop;
      for v_spouse in select jsonb_array_elements_text(coalesce(v_record.raw_record->'sources','[]'::jsonb)) loop
        v_source_id := nullif(v_source_map->>v_spouse,'')::uuid;
        if v_source_id is not null then
          insert into public.family_source_citations(family_id,source_id,event_id,citation_detail)
          values(v_import.family_id,v_source_id,v_event_id,'GEDCOM family citation') returning id into v_link_id;
          v_created_citations := v_created_citations || jsonb_build_array(v_link_id);
        end if;
      end loop;
    end if;
  end loop;

  -- Parent references intentionally missing from source records become explicit
  -- unknown-parent edges; no identity is guessed.
  for v_record in select * from public.family_import_records where import_id=p_import_id and record_type='INDI' loop
    for v_spouse in select jsonb_array_elements_text(coalesce(v_record.raw_record->'families_as_child','[]'::jsonb)) loop
      if not exists (select 1 from public.family_import_records f where f.import_id=p_import_id and f.original_xref=v_spouse
        and jsonb_array_length(coalesce(f.raw_record->'spouses','[]'::jsonb)) > 0) then
        insert into public.family_relationships(family_id, person_1_id, person_2_id, relationship_type,
          confidence, notes, sensitivity, moderation_status, created_by)
        values(v_import.family_id, null, v_record.mapped_entity_id, 'parent', 'unknown',
          'GEDCOM family group did not identify a parent', 'sensitive', 'approved', p_actor_user_id)
        returning id into v_rel_id;
        v_created_relationships := v_created_relationships || jsonb_build_array(v_rel_id);
      end if;
    end loop;
  end loop;

  update public.family_imports set status='committed', committed_at=now(),
    summary=coalesce(summary,'{}'::jsonb) || jsonb_build_object(
      'created_members',v_created_members,'created_relationships',v_created_relationships,
      'created_events',v_created_events,'created_sources',v_created_sources,'created_citations',v_created_citations,
      'resolved_person_xrefs',v_person_map,'resolved_source_xrefs',v_source_map)
    where id=p_import_id;
  return jsonb_build_object('import_id',p_import_id,'status','committed',
    'created_members',jsonb_array_length(v_created_members),
    'created_relationships',jsonb_array_length(v_created_relationships),
    'created_events',jsonb_array_length(v_created_events),
    'created_sources',jsonb_array_length(v_created_sources));
end;
$$;

create or replace function public.rollback_gedcom_import(p_import_id uuid, p_actor_user_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_import public.family_imports%rowtype;
  v_members uuid[];
  v_relationships uuid[];
  v_events uuid[];
  v_sources uuid[];
  v_citations uuid[];
begin
  select * into v_import from public.family_imports where id=p_import_id for update;
  if not found then raise exception 'import not found'; end if;
  if not exists (select 1 from public.family_memberships m where m.family_id=v_import.family_id
      and m.user_id=p_actor_user_id and m.status='active' and m.role='administrator') then raise exception 'active administrator required'; end if;
  if v_import.status <> 'committed' then raise exception 'only committed imports can be rolled back'; end if;
  select coalesce(array(select jsonb_array_elements_text(v_import.summary->'created_members')::uuid),'{}'),
    coalesce(array(select jsonb_array_elements_text(v_import.summary->'created_relationships')::uuid),'{}'),
    coalesce(array(select jsonb_array_elements_text(v_import.summary->'created_events')::uuid),'{}'),
    coalesce(array(select jsonb_array_elements_text(v_import.summary->'created_sources')::uuid),'{}'),
    coalesce(array(select jsonb_array_elements_text(v_import.summary->'created_citations')::uuid),'{}')
    into v_members,v_relationships,v_events,v_sources,v_citations;

  if exists (select 1 from public.family_relationships r where r.family_id=v_import.family_id
      and (r.person_1_id=any(v_members) or r.person_2_id=any(v_members)) and not (r.id=any(v_relationships)))
    or exists (select 1 from public.family_events e join public.family_event_people ep on ep.family_id=e.family_id and ep.event_id=e.id
      where ep.family_id=v_import.family_id and ep.family_member_id=any(v_members) and not (e.id=any(v_events)))
    or exists (select 1 from public.family_media_people mp where mp.family_id=v_import.family_id and mp.family_member_id=any(v_members))
    or exists (select 1 from public.family_source_citations sc where sc.family_id=v_import.family_id
      and (sc.family_member_id=any(v_members) or sc.relationship_id=any(v_relationships) or sc.event_id=any(v_events) or sc.source_id=any(v_sources))
      and not (sc.id=any(v_citations))) then
    raise exception 'rollback blocked: imported records have later family links; review and detach those links first';
  end if;

  delete from public.family_source_citations where id=any(v_citations);
  delete from public.family_event_people where event_id=any(v_events);
  delete from public.family_events where id=any(v_events) and family_id=v_import.family_id;
  delete from public.family_relationships where id=any(v_relationships) and family_id=v_import.family_id;
  delete from public.family_sources where id=any(v_sources) and family_id=v_import.family_id;
  delete from public.family_members where id=any(v_members) and family_id=v_import.family_id;
  update public.family_import_records set mapped_entity_id=null, mapped_entity_type=null where import_id=p_import_id;
  update public.family_imports set status='rolled_back', rolled_back_at=now(),
    summary=summary || jsonb_build_object('rollback_completed_at',now()) where id=p_import_id;
  return jsonb_build_object('import_id',p_import_id,'status','rolled_back');
end;
$$;

revoke all on function public.stage_gedcom_import(uuid,text,text,jsonb,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.commit_gedcom_import(uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.rollback_gedcom_import(uuid,uuid) from public,anon,authenticated;
grant execute on function public.stage_gedcom_import(uuid,text,text,jsonb,jsonb,uuid) to service_role;
grant execute on function public.commit_gedcom_import(uuid,uuid,jsonb) to service_role;
grant execute on function public.rollback_gedcom_import(uuid,uuid) to service_role;

comment on function public.stage_gedcom_import(uuid,text,text,jsonb,jsonb,uuid) is 'Server-only staged GEDCOM preview with content hash idempotency and existing-person duplicate candidates.';
comment on function public.commit_gedcom_import(uuid,uuid,jsonb) is 'Server-only transactional GEDCOM import. Duplicate people require explicit administrator resolution.';
comment on function public.rollback_gedcom_import(uuid,uuid) is 'Server-only transactional rollback of importer-created rows; refuses if later family links depend on imported people.';
