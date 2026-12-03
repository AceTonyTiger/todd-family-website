-- Owner-run rollback for the Phase 2 core migration on the confirmed empty baseline.
-- Run only after the complete migration and immediate checks, before any Auth
-- account/profile, family records, settings edits, media objects, or other use.
-- First remove the empty private bucket in Dashboard > Storage. This script
-- deliberately refuses to run if application data or extra Storage policies
-- have appeared. It is not a general-purpose rollback for a populated project.

begin;

do $rollback_guard$
declare
  target_family_id uuid;
  table_name text;
  has_rows boolean;
  feature_rows integer;
  feature_mismatches integer;
  unexpected_features integer;
begin
  if (select count(*) from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','p')
        and c.relname = any(array[
          'families','family_user_profiles','family_memberships','family_invitations',
          'family_settings','family_feature_settings','family_locations','family_members',
          'family_relationships','family_events','family_event_people','family_sources',
          'family_source_citations','family_media_references','family_media_people',
          'family_activity_logs','family_imports','family_import_records'
        ])) <> 18 then
    raise exception 'Rollback stopped: all 18 Phase 2 tables are not present; inspect partial migration state manually.';
  end if;

  if to_regnamespace('private') is null then
    raise exception 'Rollback stopped: private schema is missing; inspect partial migration state manually.';
  end if;

  select id into target_family_id
  from public.families where slug = 'todd-family';
  if target_family_id is null or (select count(*) from public.families) <> 1 then
    raise exception 'Rollback stopped: family shell differs from the migration-only baseline.';
  end if;
  if not exists (
    select 1 from public.families
    where id = target_family_id and name = 'The Todd Family'
      and subtitle = 'Our Story, Through the Generations'
  ) then
    raise exception 'Rollback stopped: family shell was changed after migration.';
  end if;
  if (select count(*) from public.family_settings where family_id = target_family_id) <> 1
     or (select count(*) from public.family_settings) <> 1
     or not exists (
       select 1 from public.family_settings
       where family_id = target_family_id
         and site_title = 'The Todd Family'
         and site_subtitle = 'Our Story, Through the Generations'
         and hero_image_path = '/images/highlands-dawn.jpg'
         and appearance = '{}'::jsonb
         and updated_by is null
     ) then
    raise exception 'Rollback stopped: family settings differ from the migration-only defaults.';
  end if;

  select count(*), count(*) filter (where
    (feature_key in ('time-capsule','future-ai') and enabled)
    or (feature_key not in ('time-capsule','future-ai') and not enabled)
  ), count(*) filter (where feature_key <> all(array[
    'home','family-tree','family-members','photo-albums','home-movies','family-stories',
    'timeline','historical-archive','family-map','remembering','family-recipes',
    'family-events','time-capsule','noticeboard','family-statistics',
    'personal-scrapbooks','administration','privacy-security','future-ai'
  ])) into feature_rows, feature_mismatches, unexpected_features
  from public.family_feature_settings where family_id = target_family_id;
  if feature_rows <> 19 or (select count(*) from public.family_feature_settings) <> 19
     or feature_mismatches <> 0 or unexpected_features <> 0 then
    raise exception 'Rollback stopped: feature settings differ from migration defaults.';
  end if;

  foreach table_name in array array[
    'family_user_profiles','family_memberships','family_invitations','family_locations',
    'family_members','family_relationships','family_events','family_event_people',
    'family_sources','family_source_citations','family_media_references',
    'family_media_people','family_activity_logs','family_imports','family_import_records'
  ] loop
    execute format('select exists (select 1 from public.%I)', table_name) into has_rows;
    if has_rows then
      raise exception 'Rollback stopped: public.% contains rows; preserve data and use a reviewed recovery plan.', table_name;
    end if;
  end loop;

  if exists (select 1 from storage.buckets where id = 'family-archive-private') then
    raise exception 'Rollback stopped: delete the empty archive bucket through Dashboard > Storage first.';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'family-archive-private') then
    raise exception 'Rollback stopped: archive bucket contains objects; do not delete them.';
  end if;

  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects') <> 9
     or exists (
       select 1 from pg_policies
       where schemaname = 'storage' and tablename = 'objects'
         and policyname <> all(array[
           'family_private_storage_read','family_private_storage_insert',
           'family_private_storage_update','family_private_storage_delete',
           'family_archive_anon_guard','family_archive_authenticated_select_guard',
           'family_archive_authenticated_insert_guard','family_archive_authenticated_update_guard',
           'family_archive_authenticated_delete_guard'
         ])
     ) then
    raise exception 'Rollback stopped: Storage object policy inventory differs from the migration-only state.';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = any(array[
        'families','family_user_profiles','family_memberships','family_invitations',
        'family_settings','family_feature_settings','family_locations','family_members',
        'family_relationships','family_events','family_event_people','family_sources',
        'family_source_citations','family_media_references','family_media_people',
        'family_activity_logs','family_imports','family_import_records'
      ])
      and policyname <> all(array[
        'families_member_read','families_admin_update','profile_self_read','profile_self_update',
        'membership_self_or_admin_read','invitation_admin_read','invitation_invitee_read',
        'family_settings_member_read','family_settings_admin_update','feature_settings_member_read',
        'feature_settings_admin_insert','feature_settings_admin_update','feature_settings_admin_delete',
        'locations_member_read','locations_contribute_pending','locations_admin_manage',
        'family_members_member_read','family_members_contribute_pending','family_members_admin_manage',
        'relationships_member_read','relationships_contribute_pending','relationships_admin_manage',
        'events_member_read','events_contribute_pending','events_admin_manage',
        'event_people_member_read','event_people_admin_manage','sources_member_read','sources_admin_manage',
        'citations_member_read','citations_admin_manage','media_member_read','media_admin_manage',
        'media_people_member_read','media_people_admin_manage','activity_admin_read',
        'imports_admin_read','import_records_admin_read'
      ])
  ) then
    raise exception 'Rollback stopped: an unexpected policy exists on a family table.';
  end if;
end
$rollback_guard$;

drop policy family_private_storage_read on storage.objects;
drop policy family_private_storage_insert on storage.objects;
drop policy family_private_storage_update on storage.objects;
drop policy family_private_storage_delete on storage.objects;
drop policy family_archive_anon_guard on storage.objects;
drop policy family_archive_authenticated_select_guard on storage.objects;
drop policy family_archive_authenticated_insert_guard on storage.objects;
drop policy family_archive_authenticated_update_guard on storage.objects;
drop policy family_archive_authenticated_delete_guard on storage.objects;

drop trigger on_auth_user_created_profile on auth.users;
drop trigger on_auth_user_email_updated_profile on auth.users;

drop table public.family_import_records, public.family_imports,
  public.family_activity_logs, public.family_media_people,
  public.family_media_references, public.family_source_citations,
  public.family_sources, public.family_event_people, public.family_events,
  public.family_relationships, public.family_members, public.family_locations,
  public.family_feature_settings, public.family_settings, public.family_invitations,
  public.family_memberships, public.family_user_profiles, public.families;

drop function public.accept_family_invitation(uuid);
drop function public.provision_family_invitation(uuid, uuid, uuid, text, text, uuid);
drop function public.prepare_family_invitation(uuid, uuid, text, text, uuid);
drop function public.revoke_family_membership(uuid, uuid, uuid);

drop function private.is_active_family_member(uuid);
drop function private.is_family_administrator(uuid);
drop function private.can_contribute_family(uuid);
drop function private.can_view_family_member(uuid, uuid);
drop function private.can_view_family_event(uuid, uuid);
drop function private.can_view_family_relationship(uuid, uuid);
drop function private.can_view_family_source(uuid, uuid);
drop function private.can_view_family_media(uuid, uuid);
drop function private.can_view_family_profile(uuid);
drop function private.can_write_family_object(text);
drop function private.is_family_object_admin(text);
drop function private.create_profile_for_auth_user();
drop function private.log_family_entity_change();
drop schema private;

commit;
