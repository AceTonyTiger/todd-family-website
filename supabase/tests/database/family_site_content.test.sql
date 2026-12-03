-- Synthetic local pgTAP coverage for the persistent website content manager.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
select ok((select relrowsecurity from pg_class where oid='public.family_site_content'::regclass),'feature content enforces RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_site_content_people'::regclass),'content-person links enforce RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_site_content_media'::regclass),'content-media links enforce RLS');
select ok(not has_table_privilege('anon','public.family_site_content','select'),'anonymous users have no feature content grant');
select ok(has_table_privilege('authenticated','public.family_site_content','select,insert,update,delete'),'authenticated operations remain constrained by administrator policies');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
values ('41000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','cms-admin@example.invalid','',now(),now(),now(),'{}','{}'),
       ('41000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','cms-member@example.invalid','',now(),now(),now(),'{}','{}'),
       ('41000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','cms-cross@example.invalid','',now(),now(),now(),'{}','{}');
insert into public.families(id,name,slug) values
 ('42000000-0000-0000-0000-000000000001','Synthetic CMS Family A','cms-synthetic-a'),
 ('42000000-0000-0000-0000-000000000002','Synthetic CMS Family B','cms-synthetic-b');
insert into public.family_memberships(family_id,user_id,role,status) values
 ('42000000-0000-0000-0000-000000000001','41000000-0000-0000-0000-000000000001','administrator','active'),
 ('42000000-0000-0000-0000-000000000001','41000000-0000-0000-0000-000000000002','family_member','active'),
 ('42000000-0000-0000-0000-000000000002','41000000-0000-0000-0000-000000000003','family_member','active');
insert into public.family_members(id,family_id,given_names,surname,living_status,sensitivity,moderation_status) values
 ('42600000-0000-0000-0000-000000000001','42000000-0000-0000-0000-000000000001','Alex','Synthetic','deceased','general','approved');
insert into public.family_media_references(id,family_id,object_path,media_kind,title,sensitivity) values
 ('42900000-0000-0000-0000-000000000001','42000000-0000-0000-0000-000000000001','42000000-0000-0000-0000-000000000001/synthetic-cms.jpg','photo','Synthetic CMS photo','general');
insert into public.family_site_content(id,family_id,feature_key,title,description,body,sensitivity,moderation_status,created_by) values
 ('43000000-0000-0000-0000-000000000001','42000000-0000-0000-0000-000000000001','family-stories','Synthetic public story','Visible test description','Visible test body','general','approved','41000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000002','42000000-0000-0000-0000-000000000001','personal-scrapbooks','Synthetic private note','Private test description','Private test body','sensitive','approved','41000000-0000-0000-0000-000000000001');
insert into public.family_site_content_people(family_id,content_id,family_member_id) values
 ('42000000-0000-0000-0000-000000000001','43000000-0000-0000-0000-000000000001','42600000-0000-0000-0000-000000000001');
insert into public.family_site_content_media(family_id,content_id,media_id) values
 ('42000000-0000-0000-0000-000000000001','43000000-0000-0000-0000-000000000001','42900000-0000-0000-0000-000000000001');

set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"41000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select is((select count(*) from public.family_site_content),1::bigint,'active family members see approved general entries only');
select is((select count(*) from public.family_site_content_people),1::bigint,'visible person associations respect living-person privacy');
select is((select count(*) from public.family_site_content_media),1::bigint,'visible media associations respect media privacy');
select is((select count(*) from public.family_site_content where family_id='42000000-0000-0000-0000-000000000002'),0::bigint,'cross-family content is hidden');
select throws_ok($$insert into public.family_site_content(family_id,feature_key,title,sensitivity,moderation_status) values('42000000-0000-0000-0000-000000000001','family-stories','Member draft','general','approved')$$,'42501',null,'ordinary family members cannot create or approve entries');
update public.family_site_content set title='tampered' where id='43000000-0000-0000-0000-000000000001';
select is((select title from public.family_site_content where id='43000000-0000-0000-0000-000000000001'),'Synthetic public story','ordinary family members cannot edit entries');
delete from public.family_site_content where id='43000000-0000-0000-0000-000000000001';
select is((select count(*) from public.family_site_content),1::bigint,'ordinary family members cannot delete entries');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"41000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is((select count(*) from public.family_site_content),2::bigint,'administrators can review public and sensitive entries');
select lives_ok($$insert into public.family_site_content(family_id,feature_key,title,sensitivity,moderation_status,created_by) values('42000000-0000-0000-0000-000000000001','family-recipes','Synthetic recipe','general','approved','41000000-0000-0000-0000-000000000001')$$,'administrator can create a section entry');
select lives_ok($$update public.family_site_content set description='updated locally' where id='43000000-0000-0000-0000-000000000001'$$,'administrator can edit a section entry');
select lives_ok($$delete from public.family_site_content where id='43000000-0000-0000-0000-000000000001'$$,'administrator can delete a section entry');
select is((select count(*) from public.family_site_content_people where content_id='43000000-0000-0000-0000-000000000001'),0::bigint,'deleting entry removes only its person link');
select is((select count(*) from public.family_media_references where id='42900000-0000-0000-0000-000000000001'),1::bigint,'deleting entry preserves original media reference');
select * from finish();
rollback;
