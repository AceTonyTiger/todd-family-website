-- Provide only the source-linked relationship groups and verified sex markers
-- needed by the family tree. Raw GEDCOM records remain administrator-only.
create or replace function public.get_family_tree_source_layout(p_family_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_import_id uuid;
begin
  if v_user_id is null or not exists (
    select 1 from public.family_memberships m
    where m.family_id=p_family_id and m.user_id=v_user_id and m.status='active'
  ) then
    raise exception 'active family membership required';
  end if;

  select i.id into v_import_id
  from public.family_imports i
  where i.family_id=p_family_id and i.source_filename='Todd family tree.ged'
    and i.status='committed' and i.summary->>'source_active' is distinct from 'false'
  order by i.created_at desc, i.id desc limit 1;

  if v_import_id is null then
    return jsonb_build_object('groups','[]'::jsonb,'sex_by_person','{}'::jsonb);
  end if;

  return jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'xref', r.original_xref,
        'marriage', coalesce(r.raw_record->'marriage', 'null'::jsonb),
        'divorce', coalesce(r.raw_record->'divorce', 'null'::jsonb),
        'separation', coalesce(r.raw_record->'separation', 'null'::jsonb),
        'parents', coalesce((
          select jsonb_agg(distinct person.mapped_entity_id order by person.mapped_entity_id)
          from public.family_import_records person
          where person.import_id=v_import_id and person.record_type='INDI'
            and person.mapped_entity_id is not null
            and person.original_xref in (select jsonb_array_elements_text(coalesce(r.raw_record->'spouses','[]'::jsonb)))
        ), '[]'::jsonb),
        'children', coalesce((
          select jsonb_agg(distinct person.mapped_entity_id order by person.mapped_entity_id)
          from public.family_import_records person
          where person.import_id=v_import_id and person.record_type='INDI'
            and person.mapped_entity_id is not null
            and person.original_xref in (select jsonb_array_elements_text(coalesce(r.raw_record->'children','[]'::jsonb)))
        ), '[]'::jsonb)
      ) order by r.original_xref)
      from public.family_import_records r
      where r.import_id=v_import_id and r.record_type='FAM'
    ), '[]'::jsonb),
    'sex_by_person', coalesce((
      select jsonb_object_agg(identity.person_id, identity.sex)
      from (
        select r.mapped_entity_id as person_id, max(r.raw_record->>'sex') as sex
        from public.family_import_records r
        where r.import_id=v_import_id and r.record_type='INDI'
          and r.mapped_entity_id is not null and r.raw_record->>'sex' in ('M','F')
        group by r.mapped_entity_id
        having count(distinct r.raw_record->>'sex')=1
      ) identity
    ), '{}'::jsonb)
  );
end;
$$;

revoke all on function public.get_family_tree_source_layout(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_family_tree_source_layout(uuid) to authenticated;
comment on function public.get_family_tree_source_layout(uuid) is 'Returns mapped spouse/child groups, source-recorded marriage/divorce/separation dates and unambiguous sex markers to active family members; raw GEDCOM remains administrator-only.';
