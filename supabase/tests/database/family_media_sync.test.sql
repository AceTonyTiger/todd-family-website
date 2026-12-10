-- Synthetic schema/privilege checks for the administrator-only private media sync catalog.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select ok(has_column_privilege('authenticated','public.family_story_photos','original_filename','insert'),
  'active members can save a source filename through existing story RLS');
select ok(has_column_privilege('authenticated','public.family_story_photos','checksum_sha256','insert'),
  'active members can save a source checksum through existing story RLS');
select ok(has_function_privilege('service_role','public.get_family_media_sync_catalog(uuid,uuid)','execute'),
  'the private archive synchronizer can call the guarded media catalog');
select ok(not has_function_privilege('authenticated','public.get_family_media_sync_catalog(uuid,uuid)','execute'),
  'signed-in family clients cannot call the private sync catalog');
select ok(not has_function_privilege('anon','public.get_family_media_sync_catalog(uuid,uuid)','execute'),
  'anonymous clients cannot call the private sync catalog');
select ok(not has_table_privilege('service_role','public.family_stories','select'),
  'the sync service role receives no direct story table access');
select ok(not has_table_privilege('service_role','public.family_story_photos','select'),
  'the sync service role receives no direct story photo table access');
select ok(not has_table_privilege('service_role','public.family_story_people','select'),
  'the sync service role receives no direct story person table access');
select ok(not (select public from storage.buckets where id='family-stories-private'),
  'Family Stories originals remain in private storage');

select * from finish();
rollback;
