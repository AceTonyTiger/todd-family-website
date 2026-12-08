-- Synthetic RLS/constraint tests for Phase 4C. Run only on local Supabase.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select ok((select relrowsecurity from pg_class where oid='public.family_media_events'::regclass), 'media-event associations have RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_media_unidentified_people'::regclass), 'unidentified-person records have RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_member_profile_media'::regclass), 'profile media links have RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_media_albums'::regclass), 'media albums have RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_media_tag_reviews'::regclass), 'Finder tag review rows have RLS');
select ok(not has_table_privilege('anon','public.family_media_events','select')
  and not has_table_privilege('anon','public.family_media_unidentified_people','select')
  and not has_table_privilege('anon','public.family_member_profile_media','select'), 'anonymous role has no grants on Phase 4C tables');
select ok(has_table_privilege('authenticated','public.family_media_events','insert')
  and has_table_privilege('authenticated','public.family_media_events','update')
  and has_table_privilege('authenticated','public.family_media_events','delete'), 'media-event writes are granted only for RLS to enforce administrator role');
select ok(not has_table_privilege('service_role','public.family_media_events','select')
  and not has_table_privilege('service_role','public.family_media_unidentified_people','select')
  and not has_table_privilege('service_role','public.family_member_profile_media','select'), 'server role gets no unnecessary Phase 4C table grants');
select ok(not has_table_privilege('anon','public.family_media_tag_reviews','select')
  and not has_table_privilege('service_role','public.family_media_tag_reviews','select'), 'tag review rows are unavailable to anonymous and service API roles');
select ok(not has_function_privilege('anon','private.can_view_family_location(uuid,uuid)','execute'), 'anonymous role cannot call location privacy helper');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid='private.can_view_family_media(uuid,uuid)'::regprocedure), 'media visibility helper remains security definer with an empty search path');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid='private.can_view_family_location(uuid,uuid)'::regprocedure), 'location visibility helper is security definer with an empty search path');
select ok(exists(select 1 from information_schema.columns where table_schema='public' and table_name='family_members' and column_name='alternate_names'), 'alternative names have persistent storage');
select ok(exists(select 1 from information_schema.columns where table_schema='public' and table_name='family_media_references' and column_name='historical_story'), 'historical media stories have persistent storage');

insert into public.families(id,name,slug) values ('32000000-0000-0000-0000-000000000001','Synthetic Phase 4C','phase4c-synthetic');
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data) values
 ('31000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','phase4c-admin@example.invalid','',now(),now(),now(),'{}','{}'),
 ('31000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','phase4c-member@example.invalid','',now(),now(),now(),'{}','{}'),
 ('31000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','phase4c-reader@example.invalid','',now(),now(),now(),'{}','{}');
insert into public.family_memberships(family_id,user_id,role,status) values
 ('32000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','administrator','active'),
 ('32000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000002','family_member','active'),
 ('32000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000003','read_only','active');
insert into public.family_locations(id,family_id,label,place_text,sensitivity,moderation_status) values
 ('32500000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','Visible location','Example place','general','approved'),
 ('32500000-0000-0000-0000-000000000002','32000000-0000-0000-0000-000000000001','Restricted location','Private place','sensitive','approved');
insert into public.family_members(id,family_id,given_names,surname,maiden_or_previous_names,alternate_names,living_status,sensitivity,moderation_status) values
 ('32600000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','Morgan','Example','{}','{"M. Example"}','deceased','general','approved'),
 ('32600000-0000-0000-0000-000000000002','32000000-0000-0000-0000-000000000001','Rowan','Sample','{}','{}','living','sensitive','approved');
insert into public.family_events(id,family_id,event_type,title,event_date,sensitivity,moderation_status,location_id,place_text) values
 ('32700000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','family_gathering','Visible gathering','1950-01-01','general','approved','32500000-0000-0000-0000-000000000001','Example place'),
 ('32700000-0000-0000-0000-000000000002','32000000-0000-0000-0000-000000000001','wedding','Restricted wedding','2000-01-01','general','approved','32500000-0000-0000-0000-000000000001','Example place');
insert into public.family_event_people(family_id,event_id,family_member_id) values
 ('32000000-0000-0000-0000-000000000001','32700000-0000-0000-0000-000000000001','32600000-0000-0000-0000-000000000001'),
 ('32000000-0000-0000-0000-000000000001','32700000-0000-0000-0000-000000000002','32600000-0000-0000-0000-000000000002');
insert into public.family_media_references(id,family_id,object_path,media_kind,title,location_id,sensitivity) values
 ('32800000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001/sample/visible.jpg','photo','Visible photograph','32500000-0000-0000-0000-000000000001','general'),
 ('32800000-0000-0000-0000-000000000002','32000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001/sample/living.jpg','photo','Living person photograph','32500000-0000-0000-0000-000000000001','general'),
 ('32800000-0000-0000-0000-000000000003','32000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001/sample/place.jpg','video','Restricted place video','32500000-0000-0000-0000-000000000002','general');
insert into public.family_media_people(family_id,media_id,family_member_id) values
 ('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','32600000-0000-0000-0000-000000000001'),
 ('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000002','32600000-0000-0000-0000-000000000002');
insert into public.family_media_events(family_id,media_id,event_id) values
 ('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','32700000-0000-0000-0000-000000000001'),
 ('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000002','32700000-0000-0000-0000-000000000002');
insert into public.family_media_unidentified_people(family_id,media_id,label) values
 ('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','Unidentified person near the doorway');
insert into public.family_member_profile_media(family_id,family_member_id,media_id) values
 ('32000000-0000-0000-0000-000000000001','32600000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001');

set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
select throws_ok($$select * from public.family_media_events$$,'42501',null,'anonymous REST access to event links is denied');
select throws_ok($$select * from public.family_media_tag_reviews$$,'42501',null,'anonymous REST access to Finder tag review is denied');
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select is((select count(*) from public.family_media_references),3::bigint,'active member sees all family media rows under current media visibility policy');
select is((select count(*) from public.family_media_people),2::bigint,'approved family member links remain visible regardless of living status');
select is((select count(*) from public.family_media_events),2::bigint,'approved family event links remain visible when event policy allows them');
select is((select count(*) from public.family_media_unidentified_people),1::bigint,'unidentified people can be reviewed on visible media');
select is((select count(*) from public.family_member_profile_media),1::bigint,'safe profile photograph is visible on the family profile');
select is((select count(*) from public.family_media_tag_reviews),0::bigint,'members cannot inspect sensitive Finder tags');
select throws_ok($$insert into public.family_media_events(family_id,media_id,event_id) values('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','32700000-0000-0000-0000-000000000002')$$,'42501',null,'family member cannot change media-event associations');
select throws_ok($$insert into public.family_media_people(family_id,media_id,family_member_id) values('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','32600000-0000-0000-0000-000000000002')$$,'42501',null,'family member cannot tag a living person');
select throws_ok($$insert into public.family_media_tag_reviews(family_id,media_id,tag_text,tag_kind) values('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','Synthetic tag','unknown')$$,'42501',null,'family member cannot expose or create private tag review content');
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select throws_ok($$insert into public.family_media_unidentified_people(family_id,media_id,label) values('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','Reader edit')$$,'42501',null,'read-only user cannot add unidentified people');
select throws_ok($$insert into public.family_media_albums(family_id,title) values('32000000-0000-0000-0000-000000000001','Reader album')$$,'42501',null,'read-only user cannot create albums');
select lives_ok($$update public.family_member_profile_media set media_id='32800000-0000-0000-0000-000000000003' where family_member_id='32600000-0000-0000-0000-000000000001'$$,'read-only updates are filtered without an exception');
select is((select media_id from public.family_member_profile_media where family_member_id='32600000-0000-0000-0000-000000000001'),'32800000-0000-0000-0000-000000000001'::uuid,'read-only cannot change profile picture links');
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is((select count(*) from public.family_media_references),3::bigint,'administrator can review all synthetic media');
select lives_ok($$insert into public.family_media_events(family_id,media_id,event_id) values('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000003','32700000-0000-0000-0000-000000000001')$$,'administrator can link media and family events');
select lives_ok($$insert into public.family_media_unidentified_people(family_id,media_id,label) values('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000003','Person to identify later')$$,'administrator can mark an unknown person for later identification');
select lives_ok($$insert into public.family_media_albums(family_id,title) values('32000000-0000-0000-0000-000000000001','Synthetic album')$$,'administrator can create a private media album');
select lives_ok($$insert into public.family_media_tag_reviews(family_id,media_id,tag_text,tag_kind,candidate_family_member_ids) values('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000003','Synthetic tag','person',array['32600000-0000-0000-0000-000000000001'::uuid])$$,'administrator can stage an ambiguous tag for manual review');
select throws_ok($$insert into public.family_media_events(family_id,media_id,event_id) values('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001')$$,'23503',null,'foreign keys prevent linking records outside their matching family');
select * from finish();
rollback;
