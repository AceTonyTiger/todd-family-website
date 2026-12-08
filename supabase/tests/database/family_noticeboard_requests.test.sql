-- Synthetic-only checks for immediate chat and review-gated family requests.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
values ('61000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000000','authenticated','authenticated','notice-admin@example.invalid','',now(),now(),now(),'{}','{}'),
       ('61000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000000','authenticated','authenticated','notice-member@example.invalid','',now(),now(),now(),'{}','{}');
insert into public.families(id,name,slug) values ('62000000-0000-0000-0000-000000000011','Synthetic Notice Family','synthetic-notice');
insert into public.family_memberships(family_id,user_id,role,status) values
 ('62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000011','administrator','active'),
 ('62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','family_member','active');
insert into public.family_members(id,family_id,given_names,surname,living_status,sensitivity,moderation_status) values
 ('63000000-0000-0000-0000-000000000011','62000000-0000-0000-0000-000000000011','Synthetic','Relative One','deceased','general','approved'),
 ('63000000-0000-0000-0000-000000000012','62000000-0000-0000-0000-000000000011','Synthetic','Relative Two','deceased','general','approved');

set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-0000-0000-000000000012',true);
select lives_ok($$insert into public.family_notice_posts(id,family_id,author_user_id,post_type,category,title,body,moderation_status) values('64000000-0000-0000-0000-000000000011','62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','discussion','message','Synthetic chat message','Visible immediately','approved')$$,'family member chat messages are immediately approved');
select lives_ok($$insert into public.family_notice_posts(id,family_id,author_user_id,post_type,category,title,body,suggestion,moderation_status) values('64000000-0000-0000-0000-000000000012','62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','contribution','missing_relative','Synthetic new relative','Request details','{"given_names":"Synthetic","surname":"New Relative","related_member_id":"63000000-0000-0000-0000-000000000011","relationship_type":"parent"}','pending')$$,'new family member request enters review pending');
select lives_ok($$insert into public.family_notice_posts(id,family_id,author_user_id,post_type,category,title,body,suggestion,moderation_status) values('64000000-0000-0000-0000-000000000013','62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','contribution','relationship','Synthetic relationship','Request details','{"person_1_id":"63000000-0000-0000-0000-000000000011","person_2_id":"63000000-0000-0000-0000-000000000012","relationship_type":"sibling"}','pending')$$,'new relationship request enters review pending');
select lives_ok($$insert into public.family_notice_posts(id,family_id,author_user_id,post_type,category,title,body,suggestion,moderation_status) values('64000000-0000-0000-0000-000000000014','62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','contribution','invitation_request','Synthetic invitation request','Please invite a relative','{"requested_email":"relative@example.invalid","requested_name":"Synthetic Relative"}','pending')$$,'website invitation request enters review pending');
select lives_ok($$insert into public.family_notice_posts(id,family_id,author_user_id,post_type,category,title,body,suggestion,moderation_status) values
 ('64000000-0000-0000-0000-000000000015','62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','contribution','photo','Synthetic photo contribution','Photo details','{}','pending'),
 ('64000000-0000-0000-0000-000000000016','62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','contribution','document','Synthetic document contribution','Document details','{}','pending'),
 ('64000000-0000-0000-0000-000000000017','62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','contribution','amendment','Synthetic amendment','Suggested correction','{"target_member_id":"63000000-0000-0000-0000-000000000011","field":"biography","value":"Synthetic approved correction"}','pending'),
 ('64000000-0000-0000-0000-000000000018','62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','contribution','memory','Synthetic family memory','Memory details','{}','pending'),
 ('64000000-0000-0000-0000-000000000019','62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','contribution','link','Synthetic useful link','Link details','{}','pending')$$,'archive contribution categories enter the pending administrator queue');
select is((select count(*) from public.family_notice_posts where family_id='62000000-0000-0000-0000-000000000011' and author_user_id='61000000-0000-0000-0000-000000000012' and moderation_status='pending'),8::bigint,'all requests and archive contributions remain pending until review');
select throws_ok($$insert into public.family_notice_posts(family_id,author_user_id,post_type,category,title,moderation_status) values('62000000-0000-0000-0000-000000000011','61000000-0000-0000-0000-000000000012','discussion','notice','Unauthorized announcement','approved')$$,'42501',null,'family member cannot publish administrator announcements');

select set_config('request.jwt.claim.sub','61000000-0000-0000-0000-000000000011',true);
select lives_ok($$select public.review_family_notice_post('62000000-0000-0000-0000-000000000011','64000000-0000-0000-0000-000000000012','approved','Reviewed synthetic request','{"given_names":"Synthetic","surname":"New Relative","related_member_id":"63000000-0000-0000-0000-000000000011","relationship_type":"parent"}'::jsonb)$$,'administrator approval applies a missing relative request');
select is((select count(*) from public.family_members where family_id='62000000-0000-0000-0000-000000000011' and given_names='Synthetic' and surname='New Relative'),1::bigint,'approved missing relative is added to the family tree');
select lives_ok($$select public.review_family_notice_post('62000000-0000-0000-0000-000000000011','64000000-0000-0000-0000-000000000017','approved','Reviewed synthetic amendment','{"target_member_id":"63000000-0000-0000-0000-000000000011","field":"biography","value":"Synthetic approved correction"}'::jsonb)$$,'administrator approval applies an amendment');
select is((select biography from public.family_members where id='63000000-0000-0000-0000-000000000011'),'Synthetic approved correction','approved amendment updates only the requested family record');
select lives_ok($$select public.review_family_notice_post('62000000-0000-0000-0000-000000000011','64000000-0000-0000-0000-000000000013','approved','Reviewed synthetic relationship','{"person_1_id":"63000000-0000-0000-0000-000000000011","person_2_id":"63000000-0000-0000-0000-000000000012","relationship_type":"sibling"}'::jsonb)$$,'administrator approval applies a relationship request');
select is((select count(*) from public.family_relationships where family_id='62000000-0000-0000-0000-000000000011' and relationship_type='sibling'),1::bigint,'approved relationship is added to the family tree');
select lives_ok($$select public.review_family_notice_post('62000000-0000-0000-0000-000000000011','64000000-0000-0000-0000-000000000014','approved','Reviewed invitation request','{}'::jsonb)$$,'administrator can review an invitation request');
select is((select count(*) from public.family_memberships where family_id='62000000-0000-0000-0000-000000000011'),2::bigint,'reviewing an invitation request does not automatically grant membership');
reset role;
select * from finish();
rollback;
