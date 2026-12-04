-- Keep street-number text out of member-visible event and place rows, including
-- future approved edits/imports. Administrator access and source values remain.

create or replace function private.can_view_family_event(target_family_id uuid, target_event_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_events e
      where e.family_id = target_family_id and e.id = target_event_id
        and e.moderation_status = 'approved' and e.sensitivity = 'general'
        and coalesce(e.place_text, '') !~ '[0-9]'
        and not exists (
          select 1 from public.family_event_people ep
          where ep.family_id = e.family_id and ep.event_id = e.id
            and not (select private.can_view_family_member(ep.family_id, ep.family_member_id))
        )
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
        and coalesce(l.label, '') !~ '[0-9]'
        and coalesce(l.place_text, '') !~ '[0-9]'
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
    and coalesce(label, '') !~ '[0-9]'
    and coalesce(place_text, '') !~ '[0-9]'
  ));

drop policy if exists site_content_member_read on public.family_site_content;
create policy site_content_member_read on public.family_site_content for select to authenticated
using (
  (select private.is_family_administrator(family_id))
  or ((select private.is_active_family_member(family_id))
    and moderation_status = 'approved' and sensitivity = 'general'
    and coalesce(place_text, '') !~ '[0-9]')
);

drop policy if exists site_content_people_member_read on public.family_site_content_people;
create policy site_content_people_member_read on public.family_site_content_people for select to authenticated
using (
  (select private.is_family_administrator(family_id))
  or (
    (select private.is_active_family_member(family_id))
    and exists (select 1 from public.family_site_content c
      where c.family_id = family_site_content_people.family_id
        and c.id = family_site_content_people.content_id
        and c.moderation_status = 'approved' and c.sensitivity = 'general'
        and coalesce(c.place_text, '') !~ '[0-9]')
    and (select private.can_view_family_member(family_id, family_member_id))
  )
);

drop policy if exists site_content_media_member_read on public.family_site_content_media;
create policy site_content_media_member_read on public.family_site_content_media for select to authenticated
using (
  (select private.is_family_administrator(family_id))
  or (
    (select private.is_active_family_member(family_id))
    and exists (select 1 from public.family_site_content c
      where c.family_id = family_site_content_media.family_id
        and c.id = family_site_content_media.content_id
        and c.moderation_status = 'approved' and c.sensitivity = 'general'
        and coalesce(c.place_text, '') !~ '[0-9]')
    and (select private.can_view_family_media(family_id, media_id))
  )
);

revoke all on function private.can_view_family_event(uuid, uuid) from public, anon;
revoke all on function private.can_view_family_location(uuid, uuid) from public, anon;
grant execute on function private.can_view_family_event(uuid, uuid) to authenticated;
grant execute on function private.can_view_family_location(uuid, uuid) to authenticated;
