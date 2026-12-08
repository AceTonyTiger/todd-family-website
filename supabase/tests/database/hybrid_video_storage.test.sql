-- Synthetic local-only checks for hybrid video schema and link privacy.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select ok(exists(select 1 from information_schema.columns where table_schema='public' and table_name='family_media_references' and column_name='external_video_url'), 'video records support an external full-length URL');
select ok((select is_nullable='YES' from information_schema.columns where table_schema='public' and table_name='family_media_references' and column_name='object_path'), 'external-only media can omit a private object path');
select ok(not has_table_privilege('anon','public.family_media_references','select'), 'anonymous visitors cannot read external family video links');

insert into public.families(id,name,slug) values ('72000000-0000-0000-0000-000000000001','Synthetic Hybrid Video Family','hybrid-video-synthetic');
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data) values
 ('71000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','hybrid-admin@example.invalid','',now(),now(),now(),'{}','{}'),
 ('71000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','hybrid-member@example.invalid','',now(),now(),now(),'{}','{}'),
 ('71000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','hybrid-reader@example.invalid','',now(),now(),now(),'{}','{}');
insert into public.family_memberships(family_id,user_id,role,status) values
 ('72000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000001','administrator','active'),
 ('72000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000002','family_member','active'),
 ('72000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000003','read_only','active');
insert into public.family_media_references(id,family_id,object_path,media_kind,title,description,external_video_url,sensitivity) values
 ('73000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001',null,'video','External only','Synthetic external-only entry','https://drive.google.com/file/d/synthetic/view','general'),
 ('73000000-0000-0000-0000-000000000002','72000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001/edited-previews/synthetic.mp4','video','Private preview and full recording','Synthetic hybrid entry','https://www.dropbox.com/scl/fi/synthetic/recording.mp4?dl=0','general'),
 ('73000000-0000-0000-0000-000000000003','72000000-0000-0000-0000-000000000001',null,'video','Hidden external video','Sensitive synthetic entry','https://drive.google.com/file/d/hidden/view','sensitive');

select throws_ok($$insert into public.family_media_references(family_id,object_path,media_kind,external_video_url) values ('72000000-0000-0000-0000-000000000001',null,'video','https://video.example.invalid/watch/1')$$,'23514',null,'database rejects unsupported external hosts');
select throws_ok($$insert into public.family_media_references(family_id,object_path,media_kind,external_video_url) values ('72000000-0000-0000-0000-000000000001',null,'video','https://drive.google.com/'||repeat('a',2000))$$,'23514',null,'database rejects overlong external URLs');
select throws_ok($$insert into public.family_media_references(family_id,object_path,media_kind,external_video_url) values ('72000000-0000-0000-0000-000000000001',null,'video',null)$$,'23514',null,'video must have either private media or an approved external link');
select throws_ok($$insert into public.family_media_references(family_id,object_path,media_kind,external_video_url) values ('72000000-0000-0000-0000-000000000001',null,'photo','https://drive.google.com/file/d/photo/view')$$,'23514',null,'external URLs cannot be added to non-video media');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"71000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select is((select count(*) from public.family_media_references where external_video_url is not null),3::bigint,'active family member can read all family-scoped video rows under media RLS');
select is((select count(*) from public.family_media_references where id='73000000-0000-0000-0000-000000000003'),1::bigint,'active family member can read a family-scoped sensitive video row under current media RLS');
update public.family_media_references set external_video_url='https://dropbox.com/s/changed' where id='73000000-0000-0000-0000-000000000001';
reset role;
select is((select external_video_url from public.family_media_references where id='73000000-0000-0000-0000-000000000001'),'https://drive.google.com/file/d/synthetic/view','family member cannot edit the external link');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"71000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
update public.family_media_references set external_video_url='https://dropbox.com/s/changed' where id='73000000-0000-0000-0000-000000000001';
reset role;
select is((select external_video_url from public.family_media_references where id='73000000-0000-0000-0000-000000000001'),'https://drive.google.com/file/d/synthetic/view','read-only member cannot edit the external link');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"71000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
update public.family_media_references set external_video_url='https://drive.google.com/file/d/admin-updated/view' where id='73000000-0000-0000-0000-000000000001';
reset role;
select is((select external_video_url from public.family_media_references where id='73000000-0000-0000-0000-000000000001'),'https://drive.google.com/file/d/admin-updated/view','administrator can manage the external recording link');
select is((select object_path from public.family_media_references where id='73000000-0000-0000-0000-000000000002'),'72000000-0000-0000-0000-000000000001/edited-previews/synthetic.mp4','hybrid update leaves the private preview path intact');

select * from finish();
rollback;
