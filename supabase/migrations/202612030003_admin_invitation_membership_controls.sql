-- Administrator-only lifecycle controls for invitations and memberships.
-- The functions are callable only with the service role from a JWT-verified
-- Edge Function; each function independently verifies the acting membership.

create or replace function public.admin_update_family_membership(
  target_family_id uuid,
  target_membership_id uuid,
  actor_user_id uuid,
  target_role text,
  target_status text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare target public.family_memberships%rowtype; active_admin_count integer;
begin
  if target_role not in ('administrator', 'family_member', 'read_only')
    or target_status not in ('active', 'suspended') then
    raise exception 'Invalid membership role or status' using errcode = '22023';
  end if;

  perform 1 from public.families f where f.id = target_family_id for update;
  if not found then raise exception 'Family not found' using errcode = 'P0002'; end if;
  if not exists (
    select 1 from public.family_memberships m
    where m.family_id = target_family_id and m.user_id = actor_user_id
      and m.role = 'administrator' and m.status = 'active'
  ) then raise exception 'Administrator access required' using errcode = '42501'; end if;

  select * into target from public.family_memberships m
  where m.family_id = target_family_id and m.id = target_membership_id for update;
  if not found then raise exception 'Membership not found' using errcode = 'P0002'; end if;
  if target.user_id = actor_user_id then
    raise exception 'Administrators cannot change their own membership' using errcode = '23514';
  end if;
  if target.role = 'administrator' and target.status = 'active'
    and (target_role <> 'administrator' or target_status <> 'active') then
    select count(*) into active_admin_count from public.family_memberships m
    where m.family_id = target_family_id and m.role = 'administrator' and m.status = 'active';
    if active_admin_count <= 1 then raise exception 'Cannot remove the last active administrator' using errcode = '23514'; end if;
  end if;

  update public.family_memberships set role = target_role, status = target_status, updated_at = now()
  where id = target.id and family_id = target_family_id;
  insert into public.family_activity_logs(family_id, actor_user_id, action, entity_type, entity_id)
  values (target_family_id, actor_user_id,
    case when target.status = 'suspended' and target_status = 'active' then 'membership_restored'
      when target_status = 'suspended' then 'membership_suspended'
      when target.role <> target_role then 'membership_role_changed' else 'membership_updated' end,
    'family_memberships', target.id);
  return true;
end;
$$;

create or replace function public.admin_revoke_family_invitation(
  target_family_id uuid,
  target_invitation_id uuid,
  actor_user_id uuid
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare target public.family_invitations%rowtype;
begin
  perform 1 from public.families f where f.id = target_family_id for update;
  if not found then raise exception 'Family not found' using errcode = 'P0002'; end if;
  if not exists (
    select 1 from public.family_memberships m
    where m.family_id = target_family_id and m.user_id = actor_user_id
      and m.role = 'administrator' and m.status = 'active'
  ) then raise exception 'Administrator access required' using errcode = '42501'; end if;

  select * into target from public.family_invitations i
  where i.family_id = target_family_id and i.id = target_invitation_id for update;
  if not found then raise exception 'Invitation not found' using errcode = 'P0002'; end if;
  if target.status <> 'pending' then raise exception 'Only pending invitations can be revoked' using errcode = '23514'; end if;

  update public.family_invitations set status = 'revoked', revoked_at = now()
  where id = target.id and family_id = target_family_id;
  if target.auth_user_id is not null then
    update public.family_memberships set status = 'revoked', updated_at = now()
    where family_id = target_family_id and user_id = target.auth_user_id and status = 'invited';
  end if;
  insert into public.family_activity_logs(family_id, actor_user_id, action, entity_type, entity_id)
  values (target_family_id, actor_user_id, 'invitation_revoked', 'family_invitations', target.id);
  return true;
end;
$$;

revoke all on function public.admin_update_family_membership(uuid,uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function public.admin_revoke_family_invitation(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.admin_update_family_membership(uuid,uuid,uuid,text,text) to service_role;
grant execute on function public.admin_revoke_family_invitation(uuid,uuid,uuid) to service_role;
