-- Run only in a disposable local Supabase database after `supabase db reset`.
-- This suite creates synthetic identities and data and rolls everything back.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select ok((select relrowsecurity from pg_class where oid='public.family_members'::regclass), 'family member table has RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_relationships'::regclass), 'relationship table has RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_events'::regclass), 'event table has RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_media_people'::regclass), 'media-person links have RLS');
select ok((select not public from storage.buckets where id='family-archive-private'), 'family media bucket is private');
select ok(not has_table_privilege('anon','public.family_members','select'), 'anon has no family-member table grant');
select ok(not has_table_privilege('anon','public.family_memberships','select'), 'anon has no membership table grant');
select ok(has_table_privilege('authenticated','public.family_members','update'), 'admin update grant exists and RLS limits who may use it');
select ok(not has_schema_privilege('anon','private','usage'), 'private helper schema is not usable by anon');
select ok(not has_schema_privilege('anon','public','create') and not has_schema_privilege('authenticated','public','create'), 'API roles cannot create arbitrary shared public-schema objects');
select ok(not has_function_privilege('authenticated','public.provision_family_invitation(uuid,uuid,uuid,text,text,uuid)','execute'), 'browser users cannot provision invitations');
select ok(not has_function_privilege('authenticated','public.prepare_family_invitation(uuid,uuid,text,text,uuid)','execute'), 'browser users cannot stage privileged invitations');
select ok(not has_function_privilege('authenticated','public.revoke_family_membership(uuid,uuid,uuid)','execute'), 'browser users cannot call privileged revocation RPC');
select ok(
  has_table_privilege('service_role','public.families','select')
  and has_table_privilege('service_role','public.family_user_profiles','select')
  and has_table_privilege('service_role','public.family_memberships','select')
  and has_table_privilege('service_role','public.family_invitations','select'),
  'server-only Edge Functions have the minimum lookup access required by their verified flows'
);
select ok(has_table_privilege('service_role','public.family_activity_logs','insert'), 'server-only invitation failure recovery can append its audit event');
select ok(
  not has_table_privilege('service_role','public.family_members','select')
  and not has_table_privilege('service_role','public.family_members','insert')
  and not has_table_privilege('service_role','public.family_members','update')
  and not has_table_privilege('service_role','public.family_members','delete'),
  'service role has no direct access to family archive people; protected flows use caller RLS or security-definer RPCs'
);
select ok(not exists (
  select 1
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public'
    and c.relname = any(array[
      'families','family_user_profiles','family_memberships','family_invitations',
      'family_settings','family_feature_settings','family_locations','family_members',
      'family_relationships','family_events','family_event_people','family_sources',
      'family_source_citations','family_media_references','family_media_people',
      'family_media_events','family_media_unidentified_people','family_member_profile_media',
      'family_activity_logs','family_imports','family_import_records'
    ])
    and (
      (has_table_privilege('service_role',c.oid,'SELECT') and c.relname not in ('families','family_user_profiles','family_memberships','family_invitations'))
      or (has_table_privilege('service_role',c.oid,'INSERT') and c.relname <> 'family_activity_logs')
      or has_table_privilege('service_role',c.oid,'UPDATE')
      or has_table_privilege('service_role',c.oid,'DELETE')
    )
), 'service role has exactly the documented lookup and failure-audit table privileges');
select ok(not exists (
  select 1
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public'
    and c.relname = any(array[
      'families','family_user_profiles','family_memberships','family_invitations',
      'family_settings','family_feature_settings','family_locations','family_members',
      'family_relationships','family_events','family_event_people','family_sources',
      'family_source_citations','family_media_references','family_media_people',
      'family_media_events','family_media_unidentified_people','family_member_profile_media',
      'family_activity_logs','family_imports','family_import_records'
    ])
    and (
      has_table_privilege('service_role',c.oid,'TRUNCATE')
      or has_table_privilege('service_role',c.oid,'TRIGGER')
      or has_table_privilege('service_role',c.oid,'REFERENCES')
      or (current_setting('server_version_num')::integer >= 170000 and has_table_privilege('service_role',c.oid,'MAINTAIN'))
    )
), 'service role receives none of the hosted postgres default maintenance privileges on family tables');
select is((select enabled from public.family_feature_settings where feature_key='time-capsule' limit 1), false, 'time capsule starts disabled');
select is((select column_default from information_schema.columns where table_schema='public' and table_name='family_members' and column_name='sensitivity'), '''sensitive''::text', 'family member sensitivity defaults restrictive');

insert into public.families (id,name,slug) values
 ('40000000-0000-0000-0000-000000000001','Synthetic Other Family','synthetic-other-family')
on conflict do nothing;

insert into auth.users (id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
values
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','admin-a@example.invalid','',now(),now(),now(),'{}','{}'),
 ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','admin-b@example.invalid','',now(),now(),now(),'{}','{}'),
 ('10000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','member@example.invalid','',now(),now(),now(),'{}','{}'),
 ('10000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','reader@example.invalid','',now(),now(),now(),'{}','{}'),
 ('10000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000000','authenticated','authenticated','pending@example.invalid','',now(),now(),now(),'{}','{}'),
 ('10000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000000','authenticated','authenticated','revoked@example.invalid','',now(),now(),now(),'{}','{}'),
 ('10000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000000','authenticated','authenticated','suspended@example.invalid','',now(),now(),now(),'{}','{}'),
 ('10000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-000000000000','authenticated','authenticated','orphan@example.invalid','',now(),now(),now(),'{}','{}'),
 ('10000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-000000000000','authenticated','authenticated','other-admin@example.invalid','',now(),now(),now(),'{}','{}');

insert into public.family_memberships(family_id,user_id,role,status)
select f.id,v.user_id,v.role,v.status from public.families f cross join (values
 ('10000000-0000-0000-0000-000000000001'::uuid,'administrator','active'),
 ('10000000-0000-0000-0000-000000000002'::uuid,'administrator','active'),
 ('10000000-0000-0000-0000-000000000003'::uuid,'family_member','active'),
 ('10000000-0000-0000-0000-000000000004'::uuid,'read_only','active'),
 ('10000000-0000-0000-0000-000000000005'::uuid,'family_member','invited'),
 ('10000000-0000-0000-0000-000000000006'::uuid,'family_member','revoked'),
 ('10000000-0000-0000-0000-000000000007'::uuid,'family_member','suspended')
) v(user_id,role,status) where f.slug='todd-family';
insert into public.family_memberships(family_id,user_id,role,status)
select f.id,'10000000-0000-0000-0000-000000000009','administrator','active'
from public.families f where f.slug='synthetic-other-family';

insert into public.family_locations(id,family_id,label,sensitivity,moderation_status)
select '20500000-0000-0000-0000-000000000001',id,'Synthetic visible location','general','approved'
from public.families where slug='todd-family';

insert into public.family_members(id,family_id,given_names,surname,living_status,sensitivity,moderation_status)
select v.id,f.id,v.given,v.surname,v.living,v.sensitivity,v.moderation from public.families f cross join (values
 ('20000000-0000-0000-0000-000000000001'::uuid,'Deceased','Visible','deceased','general','approved'),
 ('20000000-0000-0000-0000-000000000002'::uuid,'Living','Private','living','general','approved'),
 ('20000000-0000-0000-0000-000000000003'::uuid,'Unknown','Private','unknown','general','approved'),
 ('20000000-0000-0000-0000-000000000004'::uuid,'Sensitive','Person','deceased','sensitive','approved'),
 ('20000000-0000-0000-0000-000000000005'::uuid,'Pending','Draft','deceased','general','pending'),
 ('20000000-0000-0000-0000-000000000007'::uuid,'Other','Visible','deceased','general','approved')
) v(id,given,surname,living,sensitivity,moderation) where f.slug='todd-family'
union all
select '20000000-0000-0000-0000-000000000006',f.id,'Cross','Family','deceased','general','approved'
from public.families f where f.slug='synthetic-other-family';

insert into public.family_relationships(id,family_id,person_1_id,person_2_id,relationship_type,confidence,sensitivity,moderation_status)
select v.id,f.id,v.p1,v.p2,v.kind,case when v.p1 is null then 'unknown' else 'known' end,v.sensitivity,'approved' from public.families f cross join (values
 ('21000000-0000-0000-0000-000000000001'::uuid,'20000000-0000-0000-0000-000000000001'::uuid,'20000000-0000-0000-0000-000000000007'::uuid,'spouse','general'),
 ('21000000-0000-0000-0000-000000000002'::uuid,'20000000-0000-0000-0000-000000000001'::uuid,'20000000-0000-0000-0000-000000000007'::uuid,'partner','sensitive'),
 ('21000000-0000-0000-0000-000000000003'::uuid,'20000000-0000-0000-0000-000000000002'::uuid,'20000000-0000-0000-0000-000000000001'::uuid,'parent','general'),
 ('21000000-0000-0000-0000-000000000004'::uuid,null,'20000000-0000-0000-0000-000000000001'::uuid,'parent','general')
) v(id,p1,p2,kind,sensitivity) where f.slug='todd-family';

insert into public.family_events(id,family_id,event_type,title,sensitivity,moderation_status)
select v.id,f.id,'other',v.title,v.sensitivity,'approved' from public.families f cross join (values
 ('22000000-0000-0000-0000-000000000001'::uuid,'Visible synthetic event','general'),
 ('22000000-0000-0000-0000-000000000002'::uuid,'Deceased participant event','general'),
 ('22000000-0000-0000-0000-000000000003'::uuid,'Living participant event','general'),
 ('22000000-0000-0000-0000-000000000004'::uuid,'Sensitive event','sensitive')
) v(id,title,sensitivity) where f.slug='todd-family';
insert into public.family_event_people(family_id,event_id,family_member_id)
select f.id,v.event_id,v.person_id from public.families f cross join (values
 ('22000000-0000-0000-0000-000000000002'::uuid,'20000000-0000-0000-0000-000000000001'::uuid),
 ('22000000-0000-0000-0000-000000000003'::uuid,'20000000-0000-0000-0000-000000000002'::uuid)
) v(event_id,person_id) where f.slug='todd-family';

insert into public.family_sources(id,family_id,title,sensitivity)
select v.id,f.id,v.title,v.sensitivity from public.families f cross join (values
 ('23000000-0000-0000-0000-000000000001'::uuid,'Visible source','general'),
 ('23000000-0000-0000-0000-000000000002'::uuid,'Sensitive source','sensitive')
) v(id,title,sensitivity) where f.slug='todd-family';
insert into public.family_source_citations(family_id,source_id,relationship_id)
select f.id,'23000000-0000-0000-0000-000000000002','21000000-0000-0000-0000-000000000001'
from public.families f where f.slug='todd-family';

insert into public.family_media_references(id,family_id,object_path,media_kind,sensitivity)
select v.id,f.id,f.id::text || '/synthetic/' || v.file,'photo',v.sensitivity
from public.families f cross join (values
 ('24000000-0000-0000-0000-000000000001'::uuid,'general.jpg','general'),
 ('24000000-0000-0000-0000-000000000002'::uuid,'sensitive.jpg','sensitive'),
 ('24000000-0000-0000-0000-000000000003'::uuid,'living-linked.jpg','general')
) v(id,file,sensitivity) where f.slug='todd-family';
insert into public.family_media_people(family_id,media_id,family_member_id)
select f.id,'24000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000002'
from public.families f where f.slug='todd-family';
insert into storage.objects(id,bucket_id,name,metadata)
select v.id,'family-archive-private',f.id::text || '/synthetic/' || v.file,'{"mimetype":"image/jpeg"}'::jsonb
from public.families f cross join (values
 ('30000000-0000-0000-0000-000000000001'::uuid,'general.jpg'),
 ('30000000-0000-0000-0000-000000000002'::uuid,'sensitive.jpg'),
 ('30000000-0000-0000-0000-000000000003'::uuid,'living-linked.jpg')
) v(id,file) where f.slug='todd-family';

insert into public.family_invitations(id,family_id,email,role,status,auth_user_id,invited_by)
select '50000000-0000-0000-0000-000000000001',f.id,'pending@example.invalid','family_member','pending','10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000001'
from public.families f where f.slug='todd-family';
insert into public.family_invitations(id,family_id,email,role,status,auth_user_id,invited_by,expires_at)
select '50000000-0000-0000-0000-000000000002',f.id,'orphan@example.invalid','family_member','pending','10000000-0000-0000-0000-000000000008','10000000-0000-0000-0000-000000000001',now()-interval '1 day'
from public.families f where f.slug='todd-family';

-- Anonymous SQL/API role cannot read the archive or private bucket.
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
select throws_ok($$select * from public.family_members$$,'42501',null,'anonymous direct table request is denied');
select is((select count(*) from storage.objects where bucket_id='family-archive-private'),0::bigint,'anonymous direct Storage table request cannot see private objects');
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000004","role":"authenticated","email":"reader@example.invalid"}',true);
select is((select count(*) from public.family_members where family_id=(select id from public.families where slug='todd-family')),5::bigint,'read-only user sees all approved family profiles across living status and sensitivity');
select is((select count(*) from public.family_members where id='20000000-0000-0000-0000-000000000002'),1::bigint,'approved living profile is visible to an active read-only family member');
select is((select count(*) from public.family_members where id='20000000-0000-0000-0000-000000000003'),1::bigint,'approved unknown-status profile is visible to an active read-only family member');
select is((select count(*) from public.family_members where id='20000000-0000-0000-0000-000000000004'),1::bigint,'approved sensitive profile is visible to an active read-only family member');
select is((select count(*) from public.family_members where id='20000000-0000-0000-0000-000000000005'),0::bigint,'pending person is hidden');
select is((select count(*) from public.family_members where id='20000000-0000-0000-0000-000000000006'),0::bigint,'cross-family person is hidden');
select is((select count(*) from public.family_relationships),4::bigint,'all approved family-scoped relationships between visible profiles are visible');
select is((select count(*) from public.family_events),3::bigint,'general events with approved linked profiles are visible');
select is((select count(*) from public.family_event_people),2::bigint,'event-person links are visible for approved visible records');
select is((select count(*) from public.family_sources),1::bigint,'sensitive source is hidden');
select is((select count(*) from public.family_source_citations),0::bigint,'citation linked to hidden/sensitive source is hidden');
select is((select count(*) from public.family_media_references),3::bigint,'family-scoped media remains visible under current active-member media policy');
select is((select count(*) from storage.objects where bucket_id='family-archive-private'),0::bigint,'authenticated REST roles cannot read or mint Storage URLs directly');
select throws_ok($$insert into public.family_members(family_id,given_names,surname,moderation_status,created_by) select id,'Reader','Denied','pending','10000000-0000-0000-0000-000000000004' from public.families where slug='todd-family'$$,'42501',null,'read-only cannot create family records');
select throws_ok($$insert into public.family_relationships(family_id,person_1_id,person_2_id,relationship_type,confidence,moderation_status,created_by) select id,'20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000007','spouse','known','pending','10000000-0000-0000-0000-000000000004' from public.families where slug='todd-family'$$,'42501',null,'read-only cannot create relationships');
select throws_ok($$insert into public.family_events(family_id,event_type,title,moderation_status,created_by) select id,'other','Reader denied','pending','10000000-0000-0000-0000-000000000004' from public.families where slug='todd-family'$$,'42501',null,'read-only cannot create events');
select throws_ok($$insert into public.family_locations(family_id,label,moderation_status,created_by) select id,'Reader denied','pending','10000000-0000-0000-0000-000000000004' from public.families where slug='todd-family'$$,'42501',null,'read-only cannot create locations');
select lives_ok($$update public.family_members set surname='Changed by reader' where id='20000000-0000-0000-0000-000000000001'$$,'read-only update request is safely filtered');
select is((select surname from public.family_members where id='20000000-0000-0000-0000-000000000001'),'Visible','read-only cannot modify family member');
select lives_ok($$delete from public.family_members where id='20000000-0000-0000-0000-000000000001'$$,'read-only delete request is safely filtered');
select is((select count(*) from public.family_members where id='20000000-0000-0000-0000-000000000001'),1::bigint,'read-only cannot delete family member');
select lives_ok($$update public.family_locations set label='Reader edit' where id='20500000-0000-0000-0000-000000000001'$$,'read-only location update request is safely filtered');
select is((select label from public.family_locations where id='20500000-0000-0000-0000-000000000001'),'Synthetic visible location','read-only cannot modify location');
select lives_ok($$delete from public.family_locations where id='20500000-0000-0000-0000-000000000001'$$,'read-only location delete request is safely filtered');
select is((select count(*) from public.family_locations where id='20500000-0000-0000-0000-000000000001'),1::bigint,'read-only cannot delete location');
select lives_ok($$update public.family_relationships set notes='Reader edit' where id='21000000-0000-0000-0000-000000000001'$$,'read-only relationship update request is safely filtered');
select is((select notes from public.family_relationships where id='21000000-0000-0000-0000-000000000001'),'','read-only cannot modify relationship');
select lives_ok($$delete from public.family_relationships where id='21000000-0000-0000-0000-000000000001'$$,'read-only relationship delete request is safely filtered');
select is((select count(*) from public.family_relationships where id='21000000-0000-0000-0000-000000000001'),1::bigint,'read-only cannot delete relationship');
select lives_ok($$update public.family_events set title='Reader edit' where id='22000000-0000-0000-0000-000000000001'$$,'read-only event update request is safely filtered');
select is((select title from public.family_events where id='22000000-0000-0000-0000-000000000001'),'Visible synthetic event','read-only cannot modify event');
select lives_ok($$delete from public.family_events where id='22000000-0000-0000-0000-000000000001'$$,'read-only event delete request is safely filtered');
select is((select count(*) from public.family_events where id='22000000-0000-0000-0000-000000000001'),1::bigint,'read-only cannot delete event');
select throws_ok($$insert into storage.objects(bucket_id,name) values('family-archive-private','40000000-0000-0000-0000-000000000001/reader/blocked.jpg')$$,'42501',null,'read-only cannot upload private objects');

select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated","email":"member@example.invalid"}',true);
select lives_ok($$insert into public.family_members(family_id,given_names,surname,moderation_status,created_by) select id,'Member','Pending','pending','10000000-0000-0000-0000-000000000003' from public.families where slug='todd-family'$$,'family member may submit a pending person');
select throws_ok($$insert into public.family_members(family_id,given_names,surname,living_status,sensitivity,moderation_status,created_by) select id,'Member','Escalation','deceased','general','approved','10000000-0000-0000-0000-000000000003' from public.families where slug='todd-family'$$,'42501',null,'family member cannot self-approve');
select throws_ok($$update public.family_memberships set role='administrator' where user_id='10000000-0000-0000-0000-000000000003'$$,'42501',null,'family member cannot self-promote');

select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000005","role":"authenticated","email":"pending@example.invalid"}',true);
select is((select count(*) from public.family_members),0::bigint,'invited but unapproved account cannot read family data');
select is((select count(*) from storage.objects where bucket_id='family-archive-private'),0::bigint,'invited account cannot read private storage');
select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated","email":"member@example.invalid"}',true);
select throws_ok($$select public.accept_family_invitation('50000000-0000-0000-0000-000000000001')$$,'42501',null,'a different authenticated user cannot accept an invitation');
select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000005","role":"authenticated","email":"pending@example.invalid"}',true);
select lives_ok($$select public.accept_family_invitation('50000000-0000-0000-0000-000000000001')$$,'invitee can accept their own valid invitation');
select is((select status from public.family_memberships where user_id='10000000-0000-0000-0000-000000000005' and family_id=(select id from public.families where slug='todd-family')),'active','valid invitation activates only its matching membership');
select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000008","role":"authenticated","email":"orphan@example.invalid"}',true);
select throws_ok($$select public.accept_family_invitation('50000000-0000-0000-0000-000000000002')$$,'42501',null,'expired invitation cannot be accepted');

select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000006","role":"authenticated","email":"revoked@example.invalid"}',true);
select is((select count(*) from public.family_members),0::bigint,'revoked account loses direct table access');
select is((select count(*) from storage.objects where bucket_id='family-archive-private'),0::bigint,'revoked account loses direct Storage access');
select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000007","role":"authenticated","email":"suspended@example.invalid"}',true);
select is((select count(*) from public.family_members),0::bigint,'suspended account loses direct table access');

select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","email":"admin-a@example.invalid"}',true);
select is((select count(*) from public.family_members),7::bigint,'administrator can see pending and sensitive family rows');
select is((select count(*) from public.family_relationships),4::bigint,'administrator can see sensitive relationships');
select is((select count(*) from storage.objects where bucket_id='family-archive-private'),0::bigint,'administrator also uses the short-lived media signing Edge Function');
select lives_ok($$update public.family_members set biography='Synthetic admin moderation' where id='20000000-0000-0000-0000-000000000001'$$,'admin update grant and RLS policy permit moderation');
select throws_ok($$update public.family_feature_settings set enabled=true where feature_key='time-capsule' and family_id=(select id from public.families where slug='todd-family')$$,'42501',null,'administrator cannot enable Time Capsule before backend release protection');
select throws_ok($$update public.family_feature_settings set enabled=true where feature_key='future-ai' and family_id=(select id from public.families where slug='todd-family')$$,'42501',null,'administrator cannot enable deferred AI features without a separate review');
select throws_ok($$update public.family_memberships set role='family_member' where user_id='10000000-0000-0000-0000-000000000001'$$,'42501',null,'administrator cannot change their own role through REST');
select throws_ok($$select public.provision_family_invitation(gen_random_uuid(),(select id from public.families where slug='todd-family'),'10000000-0000-0000-0000-000000000008','orphan@example.invalid','family_member','10000000-0000-0000-0000-000000000001')$$,'42501',null,'authenticated administrators cannot call service-only invitation RPC');

-- The service-only provisioning transaction is retryable and leaves one pending row.
reset role;
set local role service_role;
select is(public.prepare_family_invitation('60000000-0000-0000-0000-000000000003',(select id from public.families where slug='todd-family'),'recoverable@example.invalid','family_member','10000000-0000-0000-0000-000000000001'),'60000000-0000-0000-0000-000000000003'::uuid,'server stages a durable invitation before email delivery');
select is((select auth_user_id from public.family_invitations where id='60000000-0000-0000-0000-000000000003'),null::uuid,'staged invitation stays unbound until Auth succeeds');
select lives_ok($$select public.provision_family_invitation('60000000-0000-0000-0000-000000000003',(select id from public.families where slug='todd-family'),'10000000-0000-0000-0000-000000000008','recoverable@example.invalid','family_member','10000000-0000-0000-0000-000000000001')$$,'server binds the staged invite and membership transactionally');
select lives_ok($$select public.provision_family_invitation('60000000-0000-0000-0000-000000000001',(select id from public.families where slug='todd-family'),'10000000-0000-0000-0000-000000000008','orphan@example.invalid','family_member','10000000-0000-0000-0000-000000000001')$$,'server can atomically recover an orphaned invited Auth account');
select lives_ok($$select public.provision_family_invitation('60000000-0000-0000-0000-000000000002',(select id from public.families where slug='todd-family'),'10000000-0000-0000-0000-000000000008','orphan@example.invalid','read_only','10000000-0000-0000-0000-000000000001')$$,'replaying provisioning updates invitation and membership as one retry');
select is((select count(*) from public.family_invitations where email='orphan@example.invalid' and status='pending'),1::bigint,'retry leaves exactly one pending invitation');
select is((select role from public.family_memberships where user_id='10000000-0000-0000-0000-000000000008' and family_id=(select id from public.families where slug='todd-family')),'read_only','retry role is synchronized with pending invitation');
select throws_ok($$select public.provision_family_invitation(gen_random_uuid(),(select id from public.families where slug='todd-family'),'10000000-0000-0000-0000-000000000008','orphan@example.invalid','family_member','10000000-0000-0000-0000-000000000009')$$,'42501',null,'another family administrator cannot provision against a different family');

-- Family-row locking serializes administrator revocations. These calls are run
-- sequentially here; the HTTP integration test performs the concurrent race.
select lives_ok($$select public.revoke_family_membership((select id from public.families where slug='todd-family'),(select id from public.family_memberships where user_id='10000000-0000-0000-0000-000000000002' and family_id=(select id from public.families where slug='todd-family')),'10000000-0000-0000-0000-000000000001')$$,'administrator may revoke another administrator when two are active');
select throws_ok($$select public.revoke_family_membership((select id from public.families where slug='todd-family'),(select id from public.family_memberships where user_id='10000000-0000-0000-0000-000000000001' and family_id=(select id from public.families where slug='todd-family')),'10000000-0000-0000-0000-000000000005')$$,'42501',null,'revoked administrator cannot revoke the remaining administrator');
select is((select count(*) from public.family_memberships where family_id=(select id from public.families where slug='todd-family') and role='administrator' and status='active'),1::bigint,'revocation leaves one active administrator');

select * from finish();
rollback;
