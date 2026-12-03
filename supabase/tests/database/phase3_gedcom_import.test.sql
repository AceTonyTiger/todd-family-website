-- Synthetic transaction tests for the Phase 3 importer. Run only on the local
-- disposable stack; no file or Todd family information is used.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
values ('31000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','phase3-import-admin@example.invalid','',now(),now(),now(),'{}','{}');
insert into public.families(id,name,slug) values ('32000000-0000-0000-0000-000000000001','Synthetic Import Family','phase3-synthetic-import');
insert into public.family_memberships(family_id,user_id,role,status)
values ('32000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','administrator','active');

select ok(not has_function_privilege('anon','public.stage_gedcom_import(uuid,text,text,jsonb,jsonb,uuid)','execute'), 'anonymous users cannot stage imports');
select ok(not has_function_privilege('authenticated','public.commit_gedcom_import(uuid,uuid,jsonb)','execute'), 'browser sessions cannot commit imports directly');
select ok(has_function_privilege('service_role','public.rollback_gedcom_import(uuid,uuid)','execute'), 'server role can call the guarded rollback function');
select ok(not has_function_privilege('anon','public.set_gedcom_import_duplicate_candidates(uuid,uuid,text,uuid[])','execute'), 'anonymous users cannot alter preview duplicate candidates');
select ok(has_function_privilege('authenticated','public.set_gedcom_import_duplicate_candidates(uuid,uuid,text,uuid[])','execute'), 'authenticated role can call the administrator-checked candidate function');

select lives_ok($q$
  select public.stage_gedcom_import(
    '32000000-0000-0000-0000-000000000001', 'synthetic-family.ged', repeat('a',64),
    '[
      {"record_type":"SOUR","original_xref":"@S1@","raw_record":{"title":"Synthetic source","citation":"Example citation"}},
      {"record_type":"INDI","original_xref":"@I1@","raw_record":{"given_names":"Alex","surname":"Fiction","biography":"Synthetic note","birth_date":"1900-01-01","birth_date_text":"1900","birth_date_precision":"year","alternate_names":["Alex Example Alias"],"sources":["@S1@"],"events":[{"type":"BIRT","title":"Birth","date":"1900-01-01","date_text":"1900","date_precision":"year","place":"Example Village","sources":["@S1@"]}],"families_as_child":[]}},
      {"record_type":"INDI","original_xref":"@I2@","raw_record":{"given_names":"Morgan","surname":"Sample","living_status":"unknown","birth_date":"1903-01-01","birth_date_text":"1903","birth_date_precision":"year","sources":[],"events":[],"families_as_child":[]}},
      {"record_type":"INDI","original_xref":"@I3@","raw_record":{"given_names":"Jamie","surname":"Fiction","living_status":"unknown","birth_date":"1930-01-01","birth_date_text":"ABT 1930","birth_date_precision":"approximate","sources":[],"events":[],"families_as_child":["@F1@"]}},
      {"record_type":"FAM","original_xref":"@F1@","raw_record":{"spouses":["@I1@","@I2@"],"children":["@I3@"],"marriage":{"date":"1925-01-01","date_text":"1925","date_precision":"year","place":"Example Hall"},"sources":["@S1@"]}}
    ]'::jsonb,
    '{"fixture":"synthetic"}'::jsonb,
    '31000000-0000-0000-0000-000000000001'
  )
$q$, 'synthetic GEDCOM records can be staged');

create temporary table phase3_main_import as
select id from public.family_imports where family_id='32000000-0000-0000-0000-000000000001' and file_sha256=repeat('a',64);
select is((select status from public.family_imports where id=(select id from phase3_main_import)),'preview','staging creates a review-only import');
select is((select count(*) from public.family_import_records where import_id=(select id from phase3_main_import)),5::bigint,'all individuals, family and source records are staged');
select is((public.stage_gedcom_import('32000000-0000-0000-0000-000000000001','synthetic-family.ged',repeat('a',64),'[]'::jsonb,'{}'::jsonb,'31000000-0000-0000-0000-000000000001')->>'duplicate_file')::boolean,true,'same file hash returns existing import instead of staging a duplicate');

select lives_ok($q$select public.commit_gedcom_import((select id from phase3_main_import),'31000000-0000-0000-0000-000000000001','{}'::jsonb)$q$,'administrator can commit a validated synthetic import');
select is((select count(*) from public.family_members where family_id='32000000-0000-0000-0000-000000000001'),3::bigint,'commit creates the three synthetic archive people');
select is((select alternate_names from public.family_members where family_id='32000000-0000-0000-0000-000000000001' and given_names='Alex'),array['Alex Example Alias']::text[],'GEDCOM alias metadata persists on newly imported family members');
select is((select count(*) from public.family_relationships where family_id='32000000-0000-0000-0000-000000000001'),3::bigint,'commit creates spouse and parent-child relationships');
select is((select count(*) from public.family_events where family_id='32000000-0000-0000-0000-000000000001'),2::bigint,'commit creates person birth and marriage events');
select is((select count(*) from public.family_sources where family_id='32000000-0000-0000-0000-000000000001'),1::bigint,'commit creates the synthetic source');
select is((select status from public.family_imports where id=(select id from phase3_main_import)),'committed','commit advances the import state');
select throws_ok($q$select public.commit_gedcom_import((select id from phase3_main_import),'31000000-0000-0000-0000-000000000001','{}'::jsonb)$q$,'P0001','import already committed','same import cannot commit twice');
select lives_ok($q$select public.rollback_gedcom_import((select id from phase3_main_import),'31000000-0000-0000-0000-000000000001')$q$,'owner can roll back all entities created by the synthetic import');
select is((select count(*) from public.family_members where family_id='32000000-0000-0000-0000-000000000001'),0::bigint,'rollback removes importer-created people');
select is((select count(*) from public.family_relationships where family_id='32000000-0000-0000-0000-000000000001'),0::bigint,'rollback removes importer-created relationships');
select is((select count(*) from public.family_events where family_id='32000000-0000-0000-0000-000000000001'),0::bigint,'rollback removes importer-created events');
select is((select count(*) from public.family_sources where family_id='32000000-0000-0000-0000-000000000001'),0::bigint,'rollback removes importer-created sources');
select is((select status from public.family_imports where id=(select id from phase3_main_import)),'rolled_back','rollback preserves import history with rolled-back status');

insert into public.family_members(family_id,given_names,surname,living_status,sensitivity,moderation_status)
values ('32000000-0000-0000-0000-000000000001','Pat','Duplicate','unknown','sensitive','approved');
select lives_ok($q$select public.stage_gedcom_import('32000000-0000-0000-0000-000000000001','duplicate.ged',repeat('b',64),'[{"record_type":"INDI","original_xref":"@D1@","raw_record":{"given_names":"Pat","surname":"Duplicate","birth_date":null}}]'::jsonb,'{}'::jsonb,'31000000-0000-0000-0000-000000000001')$q$,'possible person duplicate can be staged for review');
create temporary table phase3_duplicate_import as
select id from public.family_imports where family_id='32000000-0000-0000-0000-000000000001' and file_sha256=repeat('b',64);
select is((select validation_state from public.family_import_records where import_id=(select id from phase3_duplicate_import) and original_xref='@D1@'),'duplicate','potential person duplicate is marked for resolution');
select set_config('request.jwt.claim.sub','31000000-0000-0000-0000-000000000001',true);
select lives_ok($q$select public.set_gedcom_import_duplicate_candidates(
  '32000000-0000-0000-0000-000000000001',(select id from phase3_duplicate_import),'@D1@',
  array[(select id from public.family_members where family_id='32000000-0000-0000-0000-000000000001' and given_names='Pat')]
)$q$,'active administrator can annotate a staged duplicate using the guarded function');
select is((select duplicate_candidate_member_id from public.family_import_records where import_id=(select id from phase3_duplicate_import) and original_xref='@D1@'),(select id from public.family_members where family_id='32000000-0000-0000-0000-000000000001' and given_names='Pat'),'candidate association is saved for review');
select set_config('request.jwt.claim.sub','31000000-0000-0000-0000-000000000099',true);
select throws_ok($q$select public.set_gedcom_import_duplicate_candidates(
  '32000000-0000-0000-0000-000000000001',(select id from phase3_duplicate_import),'@D1@',
  array[(select id from public.family_members where family_id='32000000-0000-0000-0000-000000000001' and given_names='Pat')]
)$q$,'P0001','active administrator required','non-member cannot alter staged duplicate candidates');
select set_config('request.jwt.claim.sub','31000000-0000-0000-0000-000000000001',true);
select throws_ok($q$select public.commit_gedcom_import((select id from phase3_duplicate_import),'31000000-0000-0000-0000-000000000001','{}'::jsonb)$q$,'P0001','duplicate resolution required for @D1@','unresolved duplicate cannot be committed');
select lives_ok($q$select public.commit_gedcom_import((select id from phase3_duplicate_import),'31000000-0000-0000-0000-000000000001',jsonb_build_object('@D1@',(select id from public.family_members where family_id='32000000-0000-0000-0000-000000000001' and given_names='Pat')))$q$,'administrator can explicitly map duplicate xref to an existing person');
select is((select count(*) from public.family_members where family_id='32000000-0000-0000-0000-000000000001' and given_names='Pat'),1::bigint,'duplicate resolution does not create a second person');
select lives_ok($q$select public.rollback_gedcom_import((select id from phase3_duplicate_import),'31000000-0000-0000-0000-000000000001')$q$,'rollback of an import mapped to existing person succeeds');
select is((select count(*) from public.family_members where family_id='32000000-0000-0000-0000-000000000001' and given_names='Pat'),1::bigint,'rollback preserves the previously existing person');

select * from finish();
rollback;
