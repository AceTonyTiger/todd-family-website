-- Keep disconnected-record review behind authenticated administrator checks.
-- These functions expose no raw GEDCOM and do not delete or merge records.

create or replace function public.admin_list_disconnected_family_records(
  p_family_id uuid,
  p_anchor_person_id uuid
)
returns table (
  id uuid,
  given_names text,
  surname text,
  birth_date date,
  birth_date_text text,
  birth_date_precision text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.is_family_administrator(p_family_id) then
    raise exception 'active family administrator required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.family_members m
    where m.family_id = p_family_id and m.id = p_anchor_person_id
  ) then
    raise exception 'family anchor not found' using errcode = 'P0002';
  end if;

  return query
  with recursive reachable(person_id) as (
    select p_anchor_person_id
    union
    select case when r.person_1_id = reachable.person_id then r.person_2_id else r.person_1_id end
    from public.family_relationships r
    join reachable on r.person_1_id = reachable.person_id or r.person_2_id = reachable.person_id
    where r.family_id = p_family_id and r.person_1_id is not null and r.person_2_id is not null
  )
  select m.id, m.given_names, m.surname, m.birth_date, m.birth_date_text, m.birth_date_precision
  from public.family_members m
  where m.family_id = p_family_id
    and not exists (select 1 from reachable where reachable.person_id = m.id)
  order by m.surname, m.given_names, m.id;
end;
$$;

create or replace function public.admin_link_disconnected_family_record(
  p_family_id uuid,
  p_anchor_person_id uuid,
  p_disconnected_person_id uuid,
  p_connected_person_id uuid,
  p_relationship_type text,
  p_disconnected_is_person_1 boolean,
  p_review_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_person_1 uuid;
  v_person_2 uuid;
  v_relationship_id uuid;
begin
  if auth.uid() is null or not private.is_family_administrator(p_family_id) then
    raise exception 'active family administrator required' using errcode = '42501';
  end if;
  if p_disconnected_person_id = p_connected_person_id then
    raise exception 'choose two different family members' using errcode = '23514';
  end if;
  if p_relationship_type not in ('parent','spouse','partner','step_parent','adoptive_parent','guardian','sibling','other') then
    raise exception 'unsupported relationship type' using errcode = '23514';
  end if;
  if not exists (select 1 from public.family_members m where m.family_id=p_family_id and m.id=p_anchor_person_id)
    or not exists (select 1 from public.family_members m where m.family_id=p_family_id and m.id=p_disconnected_person_id)
    or not exists (select 1 from public.family_members m where m.family_id=p_family_id and m.id=p_connected_person_id) then
    raise exception 'family member not found' using errcode = 'P0002';
  end if;

  perform 1 from public.families f where f.id=p_family_id for update;
  if not exists (
    with recursive reachable(person_id) as (
      select p_anchor_person_id
      union
      select case when r.person_1_id=reachable.person_id then r.person_2_id else r.person_1_id end
      from public.family_relationships r
      join reachable on r.person_1_id=reachable.person_id or r.person_2_id=reachable.person_id
      where r.family_id=p_family_id and r.person_1_id is not null and r.person_2_id is not null
    )
    select 1 from reachable where person_id=p_connected_person_id
  ) then raise exception 'the selected connection target is not connected to the anchor' using errcode = '23514'; end if;
  if exists (
    with recursive reachable(person_id) as (
      select p_anchor_person_id
      union
      select case when r.person_1_id=reachable.person_id then r.person_2_id else r.person_1_id end
      from public.family_relationships r
      join reachable on r.person_1_id=reachable.person_id or r.person_2_id=reachable.person_id
      where r.family_id=p_family_id and r.person_1_id is not null and r.person_2_id is not null
    )
    select 1 from reachable where person_id=p_disconnected_person_id
  ) then raise exception 'the selected record is already connected to the anchor' using errcode = '23514'; end if;

  v_person_1 := case when p_disconnected_is_person_1 then p_disconnected_person_id else p_connected_person_id end;
  v_person_2 := case when p_disconnected_is_person_1 then p_connected_person_id else p_disconnected_person_id end;
  if exists (
    select 1 from public.family_relationships r
    where r.family_id=p_family_id and r.relationship_type=p_relationship_type
      and ((r.person_1_id=v_person_1 and r.person_2_id=v_person_2)
        or (p_relationship_type in ('spouse','partner','sibling') and r.person_1_id=v_person_2 and r.person_2_id=v_person_1))
  ) then raise exception 'this relationship is already recorded' using errcode = '23505'; end if;

  insert into public.family_relationships(
    family_id, person_1_id, person_2_id, relationship_type, confidence,
    sensitivity, notes, moderation_status, created_by
  ) values (
    p_family_id, v_person_1, v_person_2, p_relationship_type, 'known',
    'sensitive', coalesce(p_review_note,''), 'approved', auth.uid()
  ) returning id into v_relationship_id;

  insert into public.family_activity_logs(family_id,actor_user_id,action,entity_type,entity_id)
  values (p_family_id,auth.uid(),'linked_disconnected_family_record','family_relationships',v_relationship_id);
  return v_relationship_id;
end;
$$;

revoke all on function public.admin_list_disconnected_family_records(uuid,uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_link_disconnected_family_record(uuid,uuid,uuid,uuid,text,boolean,text) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_disconnected_family_records(uuid,uuid) to authenticated;
grant execute on function public.admin_link_disconnected_family_record(uuid,uuid,uuid,uuid,text,boolean,text) to authenticated;
comment on function public.admin_list_disconnected_family_records(uuid,uuid) is 'Lists profiles without a recorded relationship path to an anchor. Active family administrators only.';
comment on function public.admin_link_disconnected_family_record(uuid,uuid,uuid,uuid,text,boolean,text) is 'Adds an administrator-reviewed relationship from a disconnected profile to the anchor component; preserves all existing family records.';
