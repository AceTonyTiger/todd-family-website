-- Restore the approved family archive to active family and read-only members.
-- Membership status remains the authentication boundary. Sensitive exact address
-- records, account profiles, pending contributions, and administrator actions
-- retain their separate policies.

create or replace function private.can_view_family_member(target_family_id uuid, target_member_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_members p
      where p.family_id = target_family_id and p.id = target_member_id
        and p.moderation_status = 'approved'
    )
  );
$$;

create or replace function private.can_view_family_relationship(target_family_id uuid, target_relationship_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_relationships r
      where r.family_id = target_family_id and r.id = target_relationship_id
        and r.moderation_status = 'approved'
        and (r.person_1_id is null or (select private.can_view_family_member(r.family_id, r.person_1_id)))
        and (select private.can_view_family_member(r.family_id, r.person_2_id))
    )
  );
$$;

create or replace function private.can_view_family_location(target_family_id uuid, target_location_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_locations l
      where l.family_id = target_family_id and l.id = target_location_id
        and l.moderation_status = 'approved'
        and l.address_display_mode is distinct from 'full_address'
        and l.display_address is null
    )
  );
$$;

create or replace function private.can_view_family_media(target_family_id uuid, target_media_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_media_references mr
      where mr.family_id = target_family_id and mr.id = target_media_id
    )
  );
$$;

drop policy if exists locations_member_read on public.family_locations;
create policy locations_member_read on public.family_locations for select to authenticated
  using ((select private.is_family_administrator(family_id)) or (
    (select private.is_active_family_member(family_id))
    and moderation_status = 'approved'
    and address_display_mode is distinct from 'full_address'
    and display_address is null
  ));

drop policy if exists media_album_member_read on public.family_media_albums;
create policy media_album_member_read on public.family_media_albums for select to authenticated
  using ((select private.is_family_administrator(family_id)) or (select private.is_active_family_member(family_id)));

-- Return all mapped approved source family groups to active family/read-only
-- members. Partial source groups remain useful when an import mapping is
-- incomplete; unmapped records and raw GEDCOM XREFs are never returned.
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
  where p.family_id=p_family_id and p.moderation_status='approved';

  select i.id into v_import_id
  from public.family_imports i
  where i.family_id=p_family_id and i.status='committed'
    and i.summary->>'source_active' is distinct from 'false'
  order by i.created_at desc, i.id desc limit 1;

  if v_import_id is null then return jsonb_build_object('groups','[]'::jsonb,'sex_by_person','{}'::jsonb); end if;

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
      ) order by r.original_xref)
      from public.family_import_records r where r.import_id=v_import_id and r.record_type='FAM'
        and exists(select 1 from public.family_import_records person where person.import_id=v_import_id
          and person.record_type='INDI' and person.mapped_entity_id=any(v_visible_ids)
          and person.original_xref in (
            select jsonb_array_elements_text(coalesce(r.raw_record->'spouses','[]'::jsonb)
              || coalesce(r.raw_record->'children','[]'::jsonb))
          ))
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
comment on function public.get_family_tree_source_layout(uuid) is 'Returns mapped approved family groups and sex markers to active family members, without raw XREFs.';

revoke all on function private.can_view_family_member(uuid, uuid) from public, anon;
revoke all on function private.can_view_family_relationship(uuid, uuid) from public, anon;
revoke all on function private.can_view_family_location(uuid, uuid) from public, anon;
revoke all on function private.can_view_family_media(uuid, uuid) from public, anon;
grant execute on function private.can_view_family_member(uuid, uuid) to authenticated;
grant execute on function private.can_view_family_relationship(uuid, uuid) to authenticated;
grant execute on function private.can_view_family_location(uuid, uuid) to authenticated;
grant execute on function private.can_view_family_media(uuid, uuid) to authenticated;
