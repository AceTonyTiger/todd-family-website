-- Synthetic-only pgTAP checks for the dedicated long-form family history.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
select ok((select relrowsecurity from pg_class where oid='public.family_history_pages'::regclass),'long-form page enforces RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_history_people'::regclass),'profile links enforce RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_history_media'::regclass),'photo links enforce RLS');
select ok(not has_table_privilege('anon','public.family_history_pages','select'),'anonymous users have no page access grant');
select ok(not has_table_privilege('public','public.family_history_pages','select'),'PUBLIC has no page access grant');
select ok(has_table_privilege('authenticated','public.family_history_pages','select,insert,update,delete'),'authenticated SQL grants remain constrained by RLS');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
values ('61000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','history-admin@example.invalid','',now(),now(),now(),'{}','{}'),
       ('61000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','history-member@example.invalid','',now(),now(),now(),'{}','{}');
insert into public.families(id,name,slug) values ('62000000-0000-0000-0000-000000000001','Synthetic History Family','synthetic-history');
insert into public.family_memberships(family_id,user_id,role,status) values
 ('62000000-0000-0000-0000-000000000001','61000000-0000-0000-0000-000000000001','administrator','active'),
 ('62000000-0000-0000-0000-000000000001','61000000-0000-0000-0000-000000000002','family_member','active');
insert into public.family_members(id,family_id,given_names,surname,living_status,sensitivity,moderation_status) values
 ('63000000-0000-0000-0000-000000000001','62000000-0000-0000-0000-000000000001','Synthetic','Historian','deceased','general','approved');

set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-0000-0000-000000000001',true);
select lives_ok($$insert into public.family_history_pages(family_id,introduction,body_markdown,updated_by) values('62000000-0000-0000-0000-000000000001','Synthetic introduction','## Synthetic chapter','61000000-0000-0000-0000-000000000001')$$,'administrator can save a dedicated page');
select lives_ok($$insert into public.family_history_people(family_id,family_member_id) values('62000000-0000-0000-0000-000000000001','63000000-0000-0000-0000-000000000001')$$,'administrator can link a profile only when family record exists');
select set_config('request.jwt.claim.sub','61000000-0000-0000-0000-000000000002',true);
select is((select count(*) from public.family_history_pages),0::bigint,'active family member cannot read administrator-only family history');
select throws_ok($$insert into public.family_history_pages(family_id,introduction) values('62000000-0000-0000-0000-000000000001','unauthorized')$$,'42501',null,'ordinary family member cannot edit history');
select set_config('request.jwt.claim.sub','61000000-0000-0000-0000-000000000001',true);
select is((select count(*) from public.family_history_pages),1::bigint,'administrator can read family history');
reset role;
select * from finish();
rollback;
