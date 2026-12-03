-- Synthetic local checks for Family Record Review and citation-preserving merges.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select ok((select relrowsecurity from pg_class where oid='public.family_record_review_decisions'::regclass), 'review decisions enforce RLS');
select ok(not has_table_privilege('anon','public.family_record_review_decisions','select'), 'anonymous users have no review-decision table grant');
select ok(has_table_privilege('authenticated','public.family_record_review_decisions','select'), 'authenticated API reads are limited by administrator RLS');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
values ('31000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','review-admin@example.invalid','',now(),now(),now(),'{}','{}'),
       ('31000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','review-member@example.invalid','',now(),now(),now(),'{}','{}');
insert into public.families(id,name,slug) values ('32000000-0000-0000-0000-000000000001','Synthetic Review Family','review-synthetic');
insert into public.family_memberships(family_id,user_id,role,status) values
 ('32000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','administrator','active'),
 ('32000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000002','family_member','active');
insert into public.family_members(id,family_id,given_names,surname,living_status,sensitivity,moderation_status) values
 ('32600000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','Alex','Synthetic','deceased','general','approved');
insert into public.family_sources(id,family_id,title,citation) values
 ('32700000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','Synthetic source A','Synthetic citation A'),
 ('32700000-0000-0000-0000-000000000002','32000000-0000-0000-0000-000000000001','Synthetic source B','Synthetic citation B');
insert into public.family_events(id,family_id,event_type,title,description,event_date,event_date_text,event_date_precision,place_text,sensitivity,moderation_status) values
 ('32800000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','other','BAPM','Synthetic baptism','1900-04-02','2 APR 1900','exact','Edinburgh','general','approved'),
 ('32800000-0000-0000-0000-000000000002','32000000-0000-0000-0000-000000000001','other','Baptism','Synthetic baptism','1900-04-02','2 APR 1900','exact','Edinburgh, Scotland','general','approved');
insert into public.family_event_people(family_id,event_id,family_member_id,role) values
 ('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','32600000-0000-0000-0000-000000000001','principal'),
 ('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000002','32600000-0000-0000-0000-000000000001','principal');
insert into public.family_source_citations(family_id,source_id,event_id,citation_detail) values
 ('32000000-0000-0000-0000-000000000001','32700000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','Citation A'),
 ('32000000-0000-0000-0000-000000000001','32700000-0000-0000-0000-000000000002','32800000-0000-0000-0000-000000000002','Citation B');
insert into public.family_media_references(id,family_id,object_path,media_kind,title,sensitivity) values
 ('32900000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001/synthetic.jpg','photo','Synthetic media','general');
insert into public.family_media_events(family_id,media_id,event_id) values
 ('32000000-0000-0000-0000-000000000001','32900000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000002');
insert into public.family_imports(id,family_id,format,source_filename,status,initiated_by,summary) values
 ('33000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','gedcom','synthetic.ged','committed','31000000-0000-0000-0000-000000000001',jsonb_build_object('created_events',jsonb_build_array('32800000-0000-0000-0000-000000000002')));

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"31000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select is((select count(*) from public.family_record_review_decisions),0::bigint,'ordinary family members cannot read administrator review notes');
select throws_ok($$insert into public.family_record_review_decisions(family_id,issue_key,issue_type,reviewed_by) values('32000000-0000-0000-0000-000000000001','synthetic','duplicate_event','31000000-0000-0000-0000-000000000002')$$,'42501',null,'ordinary family members cannot add review decisions');

select set_config('request.jwt.claims','{"sub":"31000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select lives_ok($$select public.merge_equivalent_family_events('32000000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000001','32800000-0000-0000-0000-000000000002','31000000-0000-0000-0000-000000000001')$$,'administrator can merge equivalent titles and minor place variants');
select is((select count(*) from public.family_events where family_id='32000000-0000-0000-0000-000000000001'),1::bigint,'merge removes only the confirmed duplicate event');
select is((select count(*) from public.family_source_citations where family_id='32000000-0000-0000-0000-000000000001' and event_id='32800000-0000-0000-0000-000000000001'),2::bigint,'all citations from both events remain attached to the kept event');
select is((select count(*) from public.family_media_events where family_id='32000000-0000-0000-0000-000000000001' and event_id='32800000-0000-0000-0000-000000000001'),1::bigint,'media links are transferred to the kept event');
select is((select summary->'created_events' from public.family_imports where id='33000000-0000-0000-0000-000000000001'),'[]'::jsonb,'rollback manifest no longer targets the removed duplicate');
select is((select count(*) from public.family_record_review_decisions where family_id='32000000-0000-0000-0000-000000000001' and resolution='merged_events'),1::bigint,'the confirmed merge is recorded for administrator review history');
select * from finish();
rollback;
