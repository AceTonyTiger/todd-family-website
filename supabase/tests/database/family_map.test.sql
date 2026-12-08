-- Synthetic-only RLS coverage for dedicated residence coordinates.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
select ok((select relrowsecurity from pg_class where oid='public.family_members'::regclass),'residence link remains behind family member RLS');
select ok((select relrowsecurity from pg_class where oid='public.family_locations'::regclass),'coordinates remain behind location RLS');
select ok(not has_table_privilege('anon','public.family_members','select'),'anonymous users cannot select residence associations');
select ok(not has_table_privilege('anon','public.family_locations','select'),'anonymous users cannot select coordinates');
select ok(has_column_privilege('authenticated','public.family_members','residence_location_id','select'),'active members use the existing member RLS for residence fields');
select ok(has_column_privilege('authenticated','public.family_locations','latitude','select'),'active members use the existing location RLS for coordinates');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
values ('71000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','map-admin@example.invalid','',now(),now(),now(),'{}','{}'),
       ('71000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','map-member@example.invalid','',now(),now(),now(),'{}','{}');
insert into public.families(id,name,slug) values ('72000000-0000-0000-0000-000000000001','Synthetic Map Family','synthetic-map');
insert into public.family_memberships(family_id,user_id,role,status) values
 ('72000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000001','administrator','active'),
 ('72000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000002','family_member','active');
insert into public.family_locations(id,family_id,label,region,country,latitude,longitude,location_kind,sensitivity,moderation_status,created_by,address_display_mode,display_address) values
 ('73000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001','Synthetic Town','Synthetic Region','Synthetic Country',55.95,-3.19,'residence','general','approved','71000000-0000-0000-0000-000000000001','town_country',null),
 ('73000000-0000-0000-0000-000000000002','72000000-0000-0000-0000-000000000001','Private Synthetic Town','Synthetic Region','Synthetic Country',56.0,-3.2,'residence','sensitive','approved','71000000-0000-0000-0000-000000000001','full_address','10 Synthetic Road, Synthetic Town');
insert into public.family_members(id,family_id,given_names,surname,living_status,sensitivity,moderation_status,residence_location_id) values
 ('74000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001','Synthetic Living','Resident','living','general','approved','73000000-0000-0000-0000-000000000001'),
 ('74000000-0000-0000-0000-000000000002','72000000-0000-0000-0000-000000000001','Synthetic Deceased','Resident','deceased','general','approved','73000000-0000-0000-0000-000000000001'),
 ('74000000-0000-0000-0000-000000000003','72000000-0000-0000-0000-000000000001','Synthetic Private','Resident','deceased','sensitive','approved','73000000-0000-0000-0000-000000000002');

insert into public.family_location_private_details(family_id,location_id,formatted_address,address_line1,street,house_number,postcode,exact_latitude,exact_longitude,updated_by) values
 ('72000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000002','10 Synthetic Road, Synthetic Town','10 Synthetic Road','Synthetic Road','10','ZZ1 1ZZ',56.00001,-3.20001,'71000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-0000-0000-000000000001',true);
select is((select count(*) from public.family_members where residence_location_id is not null),3::bigint,'administrator can read all synthetic residence links');
select lives_ok($$update public.family_members set residence_location_id='73000000-0000-0000-0000-000000000001' where id='74000000-0000-0000-0000-000000000001'$$,'administrator can update residence without changing birth/death fields');
select set_config('request.jwt.claim.sub','71000000-0000-0000-0000-000000000002',true);
select is((select count(*) from public.family_members where residence_location_id is not null),3::bigint,'family member can read every approved profile regardless of living status or sensitivity');
select is((select count(*) from public.family_locations where id='73000000-0000-0000-0000-000000000002'),0::bigint,'family member cannot read a full-address location marker');
select is((select count(*) from public.family_location_private_details where location_id='73000000-0000-0000-0000-000000000002'),0::bigint,'family member cannot read exact private address or coordinates');
reset role;
select * from finish();
rollback;
