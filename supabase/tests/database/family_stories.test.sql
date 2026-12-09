-- Synthetic local pgTAP coverage for author-owned stories and private drafts.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('family-stories-private','family-stories-private',false,10485760,array['image/jpeg','image/png','image/webp']);
select ok((select relrowsecurity from pg_class where oid='public.family_stories'::regclass),'story rows enforce RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_story_photos'::regclass),'story photographs enforce RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_story_people'::regclass),'story person tags enforce RLS');
select ok(not (select public from storage.buckets where id='family-stories-private'),'story photo bucket is private');
select ok(not has_table_privilege('anon','public.family_stories','select'),'anonymous visitors have no story access');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
values ('41100000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','story-admin@example.invalid','',now(),now(),now(),'{}','{}'),
       ('41100000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','story-member@example.invalid','',now(),now(),now(),'{}','{}'),
       ('41100000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','story-reader@example.invalid','',now(),now(),now(),'{}','{}'),
       ('41100000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','story-other@example.invalid','',now(),now(),now(),'{}','{}');
insert into public.families(id,name,slug) values
 ('42100000-0000-0000-0000-000000000001','Synthetic Story Family','story-synthetic-a'),
 ('42100000-0000-0000-0000-000000000002','Synthetic Other Family','story-synthetic-b');
insert into public.family_memberships(family_id,user_id,role,status) values
 ('42100000-0000-0000-0000-000000000001','41100000-0000-0000-0000-000000000001','administrator','active'),
 ('42100000-0000-0000-0000-000000000001','41100000-0000-0000-0000-000000000002','family_member','active'),
 ('42100000-0000-0000-0000-000000000001','41100000-0000-0000-0000-000000000003','read_only','active'),
 ('42100000-0000-0000-0000-000000000002','41100000-0000-0000-0000-000000000004','family_member','active');
insert into public.family_stories(id,family_id,author_id,title,body,status,published_at) values
 ('43100000-0000-0000-0000-000000000001','42100000-0000-0000-0000-000000000001','41100000-0000-0000-0000-000000000001','Published sample','Shared synthetic story','published',now()),
 ('43100000-0000-0000-0000-000000000002','42100000-0000-0000-0000-000000000001','41100000-0000-0000-0000-000000000001','Admin private draft','Private synthetic draft','draft',null);
insert into storage.objects(id,bucket_id,name,metadata)
values ('44100000-0000-0000-0000-000000000001','family-stories-private','42100000-0000-0000-0000-000000000001/43100000-0000-0000-0000-000000000001/41100000-0000-0000-0000-000000000001/cover.webp','{"mimetype":"image/webp"}'::jsonb);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"41100000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select is((select count(*) from public.family_stories),1::bigint,'member sees published stories but not another author draft');
select is((select count(*) from storage.objects where bucket_id='family-stories-private'),1::bigint,'active family member can read published story photos in their family');
select lives_ok($$insert into public.family_stories(family_id,author_id,title,body,status) values('42100000-0000-0000-0000-000000000001','41100000-0000-0000-0000-000000000002','Member private draft','Unpublished writing','draft')$$,'active family member can create a private draft');
select is((select count(*) from public.family_stories),2::bigint,'author can read their own draft');
select lives_ok($$update public.family_stories set status='published',published_at=now() where author_id='41100000-0000-0000-0000-000000000002'$$,'author can publish their own draft');
select is((select count(*) from public.family_stories),2::bigint,'member can now see both published stories');
update public.family_stories set title='changed by another user' where id='43100000-0000-0000-0000-000000000001';
select is((select title from public.family_stories where id='43100000-0000-0000-0000-000000000001'),'Published sample','member cannot edit another author story');
select is((select count(*) from public.family_stories where family_id='42100000-0000-0000-0000-000000000002'),0::bigint,'cross-family stories remain hidden');
reset role;
update public.family_memberships set role='read_only' where user_id='41100000-0000-0000-0000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"41100000-0000-0000-0000-000000000002","role":"authenticated"}',true);
update public.family_stories set title='changed after downgrade' where author_id='41100000-0000-0000-0000-000000000002';
delete from public.family_stories where author_id='41100000-0000-0000-0000-000000000002';
select is((select title from public.family_stories where id=(select id from public.family_stories where author_id='41100000-0000-0000-0000-000000000002' limit 1)),'Member private draft','downgraded read-only author cannot update or remove their story');
select throws_ok($$insert into public.family_story_photos(id,family_id,story_id,object_path,thumbnail_path) values('43200000-0000-0000-0000-000000000001','42100000-0000-0000-0000-000000000001',(select id from public.family_stories where author_id='41100000-0000-0000-0000-000000000002' limit 1),'private/full.webp','private/thumb.webp')$$,'42501',null,'downgraded read-only author cannot mutate story photo metadata');

select set_config('request.jwt.claims','{"sub":"41100000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select is((select count(*) from public.family_stories),2::bigint,'read-only member sees published stories only');
select is((select count(*) from storage.objects where bucket_id='family-stories-private'),1::bigint,'read-only member can read published story photos in their family');
select throws_ok($$insert into public.family_stories(family_id,author_id,title,status) values('42100000-0000-0000-0000-000000000001','41100000-0000-0000-0000-000000000003','Read only draft','draft')$$,'42501',null,'read-only member cannot create a story');

select set_config('request.jwt.claims','{"sub":"41100000-0000-0000-0000-000000000004","role":"authenticated"}',true);
select is((select count(*) from public.family_stories where family_id='42100000-0000-0000-0000-000000000001'),0::bigint,'members of another family cannot read stories');
select is((select count(*) from storage.objects where bucket_id='family-stories-private'),0::bigint,'members of another family cannot read private story photos');

select set_config('request.jwt.claims','{"sub":"41100000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is((select count(*) from public.family_stories),3::bigint,'administrator can review drafts and published stories');
select lives_ok($$update public.family_stories set title='Admin updated draft' where id='43100000-0000-0000-0000-000000000002'$$,'administrator can edit another member story');
select * from finish();
rollback;
