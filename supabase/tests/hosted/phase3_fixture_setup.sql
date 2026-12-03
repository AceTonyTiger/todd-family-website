-- Synthetic hosted behavior fixtures. Invoked by the local test runner as a
-- single SQL statement against the explicit approved project.
-- Never insert genuine family details here.
do $fixture$
declare
  v_family uuid;
begin
  select id into strict v_family from public.families where slug = 'todd-family';
  if not exists (select 1 from storage.buckets where id='family-archive-private' and public=false) then
    raise exception 'Expected private archive bucket is missing or public';
  end if;
  if exists (select 1 from public.family_members where id in (
       '83000000-0000-4000-8000-000000000001'::uuid,'83000000-0000-4000-8000-000000000002'::uuid,
       '83000000-0000-4000-8000-000000000003'::uuid,'83000000-0000-4000-8000-000000000004'::uuid,
       '83000000-0000-4000-8000-000000000301'::uuid))
     or exists (select 1 from public.family_relationships where id='83000000-0000-4000-8000-000000000101')
     or exists (select 1 from public.family_events where id='83000000-0000-4000-8000-000000000201')
     or exists (select 1 from public.family_locations where id='83000000-0000-4000-8000-000000000601')
     or exists (select 1 from public.family_media_references where id in (
       '83000000-0000-4000-8000-000000000401'::uuid,'83000000-0000-4000-8000-000000000402'::uuid,
       '83000000-0000-4000-8000-000000000403'::uuid,'83000000-0000-4000-8000-000000000404'::uuid,
       '83000000-0000-4000-8000-000000000405'::uuid))
     or exists (select 1 from public.families where id='83000000-0000-4000-8000-000000000300'
       or slug='phase3-hosted-test-branch-20261124') then
    raise exception 'Phase 3 fixture IDs already exist; run guarded cleanup first or investigate';
  end if;
  if exists (select 1 from storage.objects where bucket_id='family-archive-private'
      and name in (v_family::text||'/phase3-hosted-check/visible.pdf',v_family::text||'/phase3-hosted-check/hidden.pdf',
        v_family::text||'/phase3-hosted-check/preview.mp4',v_family::text||'/phase3-hosted-check/thumbnail.jpg')) then
    raise exception 'Reserved synthetic Storage paths already exist; inspect before retrying';
  end if;

  insert into public.family_members(id,family_id,given_names,surname,biography,birth_date,birth_date_precision,
    living_status,sensitivity,moderation_status)
  values
    ('83000000-0000-4000-8000-000000000001',v_family,'Synthetic','Phase3Test','Hosted Phase 2E synthetic fixture','1900-01-01','year','deceased','general','approved'),
    ('83000000-0000-4000-8000-000000000002',v_family,'SyntheticLiving','Phase3Test','Synthetic hosted test record','1980-01-01','year','living','general','approved'),
    ('83000000-0000-4000-8000-000000000003',v_family,'SyntheticUnknown','Phase3Test','Synthetic hosted test record','1970-01-01','year','unknown','general','approved'),
    ('83000000-0000-4000-8000-000000000004',v_family,'SyntheticSensitive','Phase3Test','Synthetic hosted test record','1920-01-01','year','deceased','sensitive','approved');

  insert into public.family_relationships(id,family_id,person_1_id,person_2_id,relationship_type,
    sensitivity,confidence,notes,moderation_status)
  values ('83000000-0000-4000-8000-000000000101',v_family,
    '83000000-0000-4000-8000-000000000002','83000000-0000-4000-8000-000000000004',
    'partner','sensitive','known','Synthetic hosted privacy test relationship','approved');

  insert into public.family_events(id,family_id,event_type,title,description,event_date,event_date_precision,
    place_text,sensitivity,moderation_status)
  values ('83000000-0000-4000-8000-000000000201',v_family,'other','Synthetic hosted privacy event',
    'Synthetic test only','2000-01-01','year','Fictional Test Place','sensitive','approved');
  insert into public.family_event_people(family_id,event_id,family_member_id,role)
  values (v_family,'83000000-0000-4000-8000-000000000201','83000000-0000-4000-8000-000000000002','principal');

  insert into public.family_locations(id,family_id,label,place_text,sensitivity,moderation_status)
  values ('83000000-0000-4000-8000-000000000601',v_family,'Synthetic Place','Fictional Test Place','general','approved');

  insert into public.family_media_references(id,family_id,object_path,media_kind,title,description,
    external_video_url,thumbnail_object_path,captured_date,captured_date_text,captured_date_precision,
    location_id,sensitivity,checksum_sha256)
  values
    ('83000000-0000-4000-8000-000000000401',v_family,v_family::text||'/phase3-hosted-check/visible.pdf','document','Synthetic hosted visible media','Synthetic fixture only',null,null,null,'','unknown',null,'general',repeat('a',64)),
    ('83000000-0000-4000-8000-000000000402',v_family,v_family::text||'/phase3-hosted-check/hidden.pdf','document','Synthetic hosted hidden media','Synthetic fixture only',null,null,null,'','unknown',null,'sensitive',repeat('b',64)),
    ('83000000-0000-4000-8000-000000000403',v_family,null,'video','Synthetic external-only video','Synthetic external-only test','https://drive.google.com/file/d/phase5b-external-only/view',null,'1980-01-01','1980','year','83000000-0000-4000-8000-000000000601','general',repeat('c',64)),
    ('83000000-0000-4000-8000-000000000404',v_family,v_family::text||'/phase3-hosted-check/preview.mp4','video','Synthetic hybrid video','Synthetic preview plus external test','https://dropbox.com/s/phase5b-hybrid/full-video',v_family::text||'/phase3-hosted-check/thumbnail.jpg','1985-06-15','15 June 1985','exact','83000000-0000-4000-8000-000000000601','general',repeat('d',64)),
    ('83000000-0000-4000-8000-000000000405',v_family,null,'video','Synthetic restricted external video','Synthetic admin-only test','https://drive.google.com/file/d/phase5b-hidden/view',null,null,'','unknown',null,'sensitive',repeat('e',64));

  insert into public.family_media_people(family_id,media_id,family_member_id,role)
  values (v_family,'83000000-0000-4000-8000-000000000404','83000000-0000-4000-8000-000000000001','depicted');

  insert into public.families(id,name,slug)
  values ('83000000-0000-4000-8000-000000000300','Synthetic Hosted Test Branch','phase3-hosted-test-branch-20261124');
  insert into public.family_members(id,family_id,given_names,surname,biography,living_status,sensitivity,moderation_status)
  values ('83000000-0000-4000-8000-000000000301','83000000-0000-4000-8000-000000000300',
    'SyntheticCrossBranch','Phase3Test','Synthetic cross-family access test','deceased','general','approved');
end
$fixture$;
