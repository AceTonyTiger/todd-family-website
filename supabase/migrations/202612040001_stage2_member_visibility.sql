-- Stage 2 privacy repair: expose only family-approved records already classified
-- as suitable for family sharing, and prevent raw GEDCOM family layout details
-- reaching members. Living/unknown people and unresolved media remain sensitive.

-- Basic deceased profiles with no biography have no private prose to disclose.
-- Keep all living, unknown, child-sensitive, pending, and biographical rows
-- restricted. Preserve every profile ID and every source value.
update public.family_members p set sensitivity='general'
where p.moderation_status='approved' and p.living_status='deceased'
  and p.sensitivity='sensitive' and nullif(btrim(p.biography),'') is null;

-- Share only clean, approved, basic vital events whose every participant is in
-- the safe deceased-profile set. Residence, education, occupation, military,
-- and other descriptive events remain private pending owner review.
update public.family_events e set sensitivity='general'
where e.moderation_status='approved' and e.sensitivity='sensitive'
  and e.event_type in ('birth','death','marriage','wedding','anniversary','partnership','divorce')
  and nullif(btrim(e.description),'') is null
  and coalesce(e.place_text,'') !~ '[0-9]'
  and exists (select 1 from public.family_event_people ep
    where ep.family_id=e.family_id and ep.event_id=e.id)
  and not exists (
    select 1 from public.family_event_people ep
    join public.family_members p on p.family_id=ep.family_id and p.id=ep.family_member_id
    where ep.family_id=e.family_id and ep.event_id=e.id
      and not (p.moderation_status='approved' and p.sensitivity='general'
        and p.living_status='deceased' and nullif(btrim(p.biography),'') is null)
  );

-- Do not promote relationships: imported relationship notes/confidence require
-- individual review. The filtered tree RPC below still renders source groups
-- for visible profiles without disclosing hidden identities or raw XREFs.

create or replace function public.get_family_tree_source_layout(p_family_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean;
  v_import_id uuid;
  v_visible_ids uuid[];
begin
  if v_user_id is null then raise exception 'active family membership required'; end if;
  select exists (
    select 1 from public.family_memberships m
    where m.family_id=p_family_id and m.user_id=v_user_id
      and m.status='active' and m.role='administrator'
  ) into v_is_admin;
  if not v_is_admin and not exists (
    select 1 from public.family_memberships m
    where m.family_id=p_family_id and m.user_id=v_user_id and m.status='active'
      and m.role in ('family_member','read_only')
  ) then raise exception 'active family membership required'; end if;

  select coalesce(array_agg(p.id), '{}') into v_visible_ids
  from public.family_members p
  where p.family_id=p_family_id and p.moderation_status='approved'
    and p.sensitivity='general' and p.living_status='deceased';

  select i.id into v_import_id
  from public.family_imports i
  where i.family_id=p_family_id and i.source_filename='Todd family tree.ged'
    and i.status='committed' and i.summary->>'source_active' is distinct from 'false'
  order by i.created_at desc, i.id desc limit 1;

  if v_import_id is null then return jsonb_build_object('groups','[]'::jsonb,'sex_by_person','{}'::jsonb); end if;

-- Members receive filtered ID groups and date fields only where every source
-- identity in the family unit is visible; raw XREFs stay administrator-only.
  if v_is_admin then
    return jsonb_build_object(
      'groups', coalesce((
        select jsonb_agg(jsonb_build_object(
          'xref',r.original_xref,
          'marriage',coalesce(r.raw_record->'marriage','null'::jsonb),
          'divorce',coalesce(r.raw_record->'divorce','null'::jsonb),
          'separation',coalesce(r.raw_record->'separation','null'::jsonb),
          'parents',coalesce((select jsonb_agg(distinct person.mapped_entity_id order by person.mapped_entity_id)
            from public.family_import_records person where person.import_id=v_import_id and person.record_type='INDI'
              and person.mapped_entity_id is not null
              and person.original_xref in (select jsonb_array_elements_text(coalesce(r.raw_record->'spouses','[]'::jsonb)))), '[]'::jsonb),
          'children',coalesce((select jsonb_agg(distinct person.mapped_entity_id order by person.mapped_entity_id)
            from public.family_import_records person where person.import_id=v_import_id and person.record_type='INDI'
              and person.mapped_entity_id is not null
              and person.original_xref in (select jsonb_array_elements_text(coalesce(r.raw_record->'children','[]'::jsonb)))), '[]'::jsonb)
        ) order by r.original_xref)
        from public.family_import_records r where r.import_id=v_import_id and r.record_type='FAM'
      ),'[]'::jsonb),
      'sex_by_person',coalesce((select jsonb_object_agg(identity.person_id,identity.sex) from (
        select r.mapped_entity_id as person_id,max(r.raw_record->>'sex') as sex
        from public.family_import_records r where r.import_id=v_import_id and r.record_type='INDI'
          and r.mapped_entity_id is not null and r.raw_record->>'sex' in ('M','F')
        group by r.mapped_entity_id having count(distinct r.raw_record->>'sex')=1
      ) identity),'{}'::jsonb)
    );
  end if;

  return jsonb_build_object(
    'groups',coalesce((
      select jsonb_agg(jsonb_build_object(
        'parents',coalesce((select jsonb_agg(distinct person.mapped_entity_id order by person.mapped_entity_id)
          from public.family_import_records person where person.import_id=v_import_id and person.record_type='INDI'
            and person.mapped_entity_id=any(v_visible_ids)
            and person.original_xref in (select jsonb_array_elements_text(coalesce(r.raw_record->'spouses','[]'::jsonb)))), '[]'::jsonb),
        'marriage',coalesce(r.raw_record->'marriage','null'::jsonb),
        'divorce',coalesce(r.raw_record->'divorce','null'::jsonb),
        'separation',coalesce(r.raw_record->'separation','null'::jsonb),
        'children',coalesce((select jsonb_agg(distinct person.mapped_entity_id order by person.mapped_entity_id)
          from public.family_import_records person where person.import_id=v_import_id and person.record_type='INDI'
            and person.mapped_entity_id=any(v_visible_ids)
            and person.original_xref in (select jsonb_array_elements_text(coalesce(r.raw_record->'children','[]'::jsonb)))), '[]'::jsonb)
      ))
      from public.family_import_records r where r.import_id=v_import_id and r.record_type='FAM'
        and not exists (
          select 1 from jsonb_array_elements_text(
            coalesce(r.raw_record->'spouses','[]'::jsonb) || coalesce(r.raw_record->'children','[]'::jsonb)
          ) as source_xref(xref)
          left join public.family_import_records person on person.import_id=v_import_id
            and person.record_type='INDI' and person.original_xref=source_xref.xref
          where person.mapped_entity_id is null or not (person.mapped_entity_id=any(v_visible_ids))
        )
        and exists(select 1 from public.family_import_records person where person.import_id=v_import_id
          and person.record_type='INDI' and person.mapped_entity_id=any(v_visible_ids)
          and person.original_xref in (select jsonb_array_elements_text(coalesce(r.raw_record->'spouses','[]'::jsonb))))
    ),'[]'::jsonb),
    'sex_by_person',coalesce((select jsonb_object_agg(identity.person_id,identity.sex) from (
      select r.mapped_entity_id as person_id,max(r.raw_record->>'sex') as sex
      from public.family_import_records r where r.import_id=v_import_id and r.record_type='INDI'
        and r.mapped_entity_id=any(v_visible_ids) and r.raw_record->>'sex' in ('M','F')
      group by r.mapped_entity_id having count(distinct r.raw_record->>'sex')=1
    ) identity),'{}'::jsonb)
  );
end;
$$;

revoke all on function public.get_family_tree_source_layout(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_family_tree_source_layout(uuid) to authenticated;
comment on function public.get_family_tree_source_layout(uuid) is 'Administrators receive source family layout. Other active family members receive only fully visible mapped groups, related dates, and sex markers for approved general deceased people; no raw XREFs.';

-- The long-form page contains mixed historical and personal prose; retain it
-- unchanged and make it administrator-only until it receives privacy review.
drop policy if exists family_history_member_read on public.family_history_pages;
