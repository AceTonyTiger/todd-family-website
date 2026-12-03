-- Correct source identity mapping in local GEDCOM commits. Stable original
-- XREFs map to their established profile IDs without being mislabeled duplicate.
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

  -- Resolve by an explicit, previously verified source-XREF mapping first.
  -- A stable source identity is not a duplicate warning. Name-based candidate
  -- resolutions still must point to a candidate generated for this record.
  for v_record in select * from public.family_import_records where import_id = p_import_id and record_type = 'INDI' order by original_xref loop
    if p_duplicate_resolutions ? v_record.original_xref
       and p_duplicate_resolutions->>v_record.original_xref is distinct from 'separate' then
      begin v_candidate := (p_duplicate_resolutions->>v_record.original_xref)::uuid;
      exception when others then raise exception 'invalid identity mapping for %', v_record.original_xref; end;
      if v_candidate is null or not exists (select 1 from public.family_members m where m.family_id=v_import.family_id and m.id=v_candidate) then
        raise exception 'identity mapping is not a profile in this family for %', v_record.original_xref;
      end if;
      if cardinality(v_record.duplicate_candidate_member_ids) > 0
         and not (v_candidate = any(v_record.duplicate_candidate_member_ids))
         and not exists (
           select 1 from public.family_import_records previous
           join public.family_imports previous_import on previous_import.id=previous.import_id
           where previous.family_id=v_import.family_id and previous.record_type='INDI'
             and previous.original_xref=v_record.original_xref and previous.mapped_entity_id=v_candidate
             and previous_import.source_filename='Todd family tree.ged'
             and previous_import.status='committed' and previous_import.id<>p_import_id
         ) then
        raise exception 'identity mapping is neither a reviewed candidate nor a stable source-XREF mapping for %', v_record.original_xref;
      end if;
      v_imported_id := v_candidate;
    elsif cardinality(v_record.duplicate_candidate_member_ids) > 0
       and p_duplicate_resolutions->>v_record.original_xref is distinct from 'separate' then
      raise exception 'duplicate resolution required for %', v_record.original_xref;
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
      validation_state = 'valid', validation_errors='[]'::jsonb,
      duplicate_candidate_member_id=null, duplicate_candidate_member_ids='{}'::uuid[]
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
revoke all on function public.commit_gedcom_import(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.commit_gedcom_import(uuid,uuid,jsonb) to service_role;
comment on function public.commit_gedcom_import(uuid,uuid,jsonb) is 'Server-only transactional GEDCOM import. Stable source XREFs map to their prior profiles; uncertain candidates require an explicit reviewed choice.';

-- Older importer runs marked every stable-XREF match as a duplicate. Clear
-- those resolved states and retired-source warnings; retain only unresolved
-- records from the most recent authoritative Todd export for review.
with latest_todd as (
  select id from public.family_imports
  where source_filename='Todd family tree.ged' and status='committed'
  order by created_at desc, id desc limit 1
)
update public.family_import_records r
set validation_state='valid', validation_errors='[]'::jsonb,
    duplicate_candidate_member_id=null, duplicate_candidate_member_ids='{}'::uuid[]
from public.family_imports i
where i.id=r.import_id and i.family_id=r.family_id
  and i.status='committed' and r.validation_state='duplicate'
  and (r.mapped_entity_id is not null or i.source_filename<>'Todd family tree.ged'
       or i.id<>(select id from latest_todd));

update public.family_imports i
set duplicate_count=(select count(*) from public.family_import_records r where r.import_id=i.id and r.validation_state='duplicate')
where i.status='committed';
