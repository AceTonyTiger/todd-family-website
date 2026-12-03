-- Idempotently remove only the fixed synthetic fixture set from
-- phase3_fixture_setup.sql. The local runner removes the exact private Storage
-- objects before invoking this SQL. Partial fixture sets are supported, but
-- every existing reserved ID must still match its synthetic marker.
do $cleanup$
declare
  v_family uuid;
  v_branch constant uuid := '83000000-0000-4000-8000-000000000300';
  v_import record;
  v_ids constant uuid[] := array[
    '83000000-0000-4000-8000-000000000001'::uuid,'83000000-0000-4000-8000-000000000002'::uuid,
    '83000000-0000-4000-8000-000000000003'::uuid,'83000000-0000-4000-8000-000000000004'::uuid,
    '83000000-0000-4000-8000-000000000101'::uuid,'83000000-0000-4000-8000-000000000201'::uuid,
    '83000000-0000-4000-8000-000000000301'::uuid,'83000000-0000-4000-8000-000000000300'::uuid,
    '83000000-0000-4000-8000-000000000401'::uuid,'83000000-0000-4000-8000-000000000402'::uuid,
    '83000000-0000-4000-8000-000000000403'::uuid,'83000000-0000-4000-8000-000000000404'::uuid,
    '83000000-0000-4000-8000-000000000405'::uuid,'83000000-0000-4000-8000-000000000601'::uuid
  ]::uuid[];
begin
  select id into strict v_family from public.families where slug='todd-family';

  if exists (select 1 from public.families where (id=v_branch or slug='phase3-hosted-test-branch-20261124')
      and (id<>v_branch or slug<>'phase3-hosted-test-branch-20261124' or name<>'Synthetic Hosted Test Branch')) then
    raise exception 'Reserved synthetic branch marker mismatch; no fixture rows removed';
  end if;
  if exists (select 1 from public.family_members where id='83000000-0000-4000-8000-000000000001'
      and (family_id<>v_family or given_names<>'Synthetic' or surname<>'Phase3Test'
        or biography<>'Hosted Phase 2E synthetic fixture'))
     or exists (select 1 from public.family_members where id='83000000-0000-4000-8000-000000000002'
      and (family_id<>v_family or given_names<>'SyntheticLiving' or surname<>'Phase3Test'
        or biography<>'Synthetic hosted test record'))
     or exists (select 1 from public.family_members where id='83000000-0000-4000-8000-000000000003'
      and (family_id<>v_family or given_names<>'SyntheticUnknown' or surname<>'Phase3Test'
        or biography<>'Synthetic hosted test record'))
     or exists (select 1 from public.family_members where id='83000000-0000-4000-8000-000000000004'
      and (family_id<>v_family or given_names<>'SyntheticSensitive' or surname<>'Phase3Test'
        or biography<>'Synthetic hosted test record'))
     or exists (select 1 from public.family_members where id='83000000-0000-4000-8000-000000000301'
      and (family_id<>v_branch or given_names<>'SyntheticCrossBranch' or surname<>'Phase3Test'
        or biography<>'Synthetic cross-family access test')) then
    raise exception 'Reserved synthetic person marker mismatch; no fixture rows removed';
  end if;
  if exists (select 1 from public.family_relationships where id='83000000-0000-4000-8000-000000000101'
      and (family_id<>v_family or notes<>'Synthetic hosted privacy test relationship'))
     or exists (select 1 from public.family_events where id='83000000-0000-4000-8000-000000000201'
      and (family_id<>v_family or title<>'Synthetic hosted privacy event' or description<>'Synthetic test only'))
     or exists (select 1 from public.family_locations where id='83000000-0000-4000-8000-000000000601'
      and (family_id<>v_family or label<>'Synthetic Place' or place_text<>'Fictional Test Place'))
     or exists (select 1 from public.family_media_references where id='83000000-0000-4000-8000-000000000401'
      and (family_id<>v_family or title<>'Synthetic hosted visible media' or object_path<>v_family::text||'/phase3-hosted-check/visible.pdf'))
     or exists (select 1 from public.family_media_references where id='83000000-0000-4000-8000-000000000402'
      and (family_id<>v_family or title<>'Synthetic hosted hidden media' or object_path<>v_family::text||'/phase3-hosted-check/hidden.pdf'))
     or exists (select 1 from public.family_media_references where id='83000000-0000-4000-8000-000000000403'
      and (family_id<>v_family or title<>'Synthetic external-only video' or object_path is not null
        or external_video_url<>'https://drive.google.com/file/d/phase5b-external-only/view'))
     or exists (select 1 from public.family_media_references where id='83000000-0000-4000-8000-000000000404'
      and (family_id<>v_family or title<>'Synthetic hybrid video'
        or object_path<>v_family::text||'/phase3-hosted-check/preview.mp4'
        or thumbnail_object_path<>v_family::text||'/phase3-hosted-check/thumbnail.jpg'
        or external_video_url<>'https://dropbox.com/s/phase5b-hybrid/full-video'))
     or exists (select 1 from public.family_media_references where id='83000000-0000-4000-8000-000000000405'
      and (family_id<>v_family or title<>'Synthetic restricted external video' or object_path is not null
        or external_video_url<>'https://drive.google.com/file/d/phase5b-hidden/view')) then
    raise exception 'Reserved synthetic event, location, relationship, or media marker mismatch; no fixture rows removed';
  end if;
  if exists (select 1 from public.family_record_review_decisions where issue_key in (
      'synthetic-phase5b-review-permissions','synthetic-phase5b-member-review-write')
      and (family_id<>v_family or resolution_note not in ('Synthetic Phase 5B permissions fixture.','Synthetic unauthorized probe.'))) then
    raise exception 'Reserved synthetic review marker mismatch; no fixture rows removed';
  end if;

  if exists (select 1 from storage.objects where bucket_id='family-archive-private'
      and name like v_family::text||'/phase3-hosted-check/%'
      and name not in (
        v_family::text||'/phase3-hosted-check/visible.pdf',v_family::text||'/phase3-hosted-check/hidden.pdf',
        v_family::text||'/phase3-hosted-check/preview.mp4',v_family::text||'/phase3-hosted-check/thumbnail.jpg',
        v_family::text||'/phase3-hosted-check/member-upload.pdf',v_family::text||'/phase3-hosted-check/read-only-upload.pdf')) then
    raise exception 'Unknown object in reserved synthetic Storage path; no fixture rows removed';
  end if;
  if exists (select 1 from storage.objects where bucket_id='family-archive-private'
      and name like v_family::text||'/phase3-hosted-check/%') then
    raise exception 'Synthetic Storage objects must be removed before guarded database fixture cleanup';
  end if;

  if exists (select 1 from public.family_imports where family_id=v_family
      and source_filename='phase3-hosted-synthetic-import.ged'
      and file_sha256='dd9c4695106b3a33b2f90912b5bff14560b4a4fed003808b8846c876786fc1f5'
      and status <> 'rolled_back') then
    if exists (select 1 from public.family_imports where family_id=v_family
        and source_filename='phase3-hosted-synthetic-import.ged'
        and file_sha256='dd9c4695106b3a33b2f90912b5bff14560b4a4fed003808b8846c876786fc1f5'
        and status='preview') then
      delete from public.family_imports where family_id=v_family
        and source_filename='phase3-hosted-synthetic-import.ged'
        and file_sha256='dd9c4695106b3a33b2f90912b5bff14560b4a4fed003808b8846c876786fc1f5'
        and status='preview';
    end if;
    if exists (select 1 from public.family_imports where family_id=v_family
        and source_filename='phase3-hosted-synthetic-import.ged'
        and file_sha256='dd9c4695106b3a33b2f90912b5bff14560b4a4fed003808b8846c876786fc1f5'
        and status <> 'rolled_back') then
      raise exception 'A synthetic GEDCOM import is committed or otherwise unexpected; rollback before cleanup';
    end if;
  end if;
  for v_import in select id, summary from public.family_imports where family_id=v_family
      and source_filename='phase3-hosted-synthetic-import.ged'
      and file_sha256='dd9c4695106b3a33b2f90912b5bff14560b4a4fed003808b8846c876786fc1f5'
      and status='rolled_back'
  loop
    delete from public.family_activity_logs where family_id=v_family and entity_id in (
      select v_import.id
      union all select t.value::uuid from jsonb_array_elements_text(coalesce(v_import.summary->'created_members','[]'::jsonb)) as t(value)
      union all select t.value::uuid from jsonb_array_elements_text(coalesce(v_import.summary->'created_relationships','[]'::jsonb)) as t(value)
      union all select t.value::uuid from jsonb_array_elements_text(coalesce(v_import.summary->'created_events','[]'::jsonb)) as t(value)
      union all select t.value::uuid from jsonb_array_elements_text(coalesce(v_import.summary->'created_sources','[]'::jsonb)) as t(value)
      union all select t.value::uuid from jsonb_array_elements_text(coalesce(v_import.summary->'created_citations','[]'::jsonb)) as t(value)
    );
    delete from public.family_imports where id=v_import.id and family_id=v_family and status='rolled_back'
      and source_filename='phase3-hosted-synthetic-import.ged'
      and file_sha256='dd9c4695106b3a33b2f90912b5bff14560b4a4fed003808b8846c876786fc1f5';
  end loop;

  delete from public.family_event_people where event_id='83000000-0000-4000-8000-000000000201';
  delete from public.family_record_review_decisions where family_id=v_family
    and issue_key in ('synthetic-phase5b-review-permissions','synthetic-phase5b-member-review-write')
    and resolution_note in ('Synthetic Phase 5B permissions fixture.','Synthetic unauthorized probe.');
  delete from public.family_media_people where media_id in (
    '83000000-0000-4000-8000-000000000401','83000000-0000-4000-8000-000000000402',
    '83000000-0000-4000-8000-000000000403','83000000-0000-4000-8000-000000000404',
    '83000000-0000-4000-8000-000000000405');
  delete from public.family_events where id='83000000-0000-4000-8000-000000000201' and family_id=v_family;
  delete from public.family_relationships where id='83000000-0000-4000-8000-000000000101' and family_id=v_family;
  delete from public.family_media_references where id in (
    '83000000-0000-4000-8000-000000000401','83000000-0000-4000-8000-000000000402',
    '83000000-0000-4000-8000-000000000403','83000000-0000-4000-8000-000000000404',
    '83000000-0000-4000-8000-000000000405') and family_id=v_family;
  delete from public.family_locations where id='83000000-0000-4000-8000-000000000601' and family_id=v_family;
  delete from public.family_members where id in (
    '83000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000002',
    '83000000-0000-4000-8000-000000000003','83000000-0000-4000-8000-000000000004') and family_id=v_family;
  delete from public.family_activity_logs where family_id=v_family and entity_id=any(v_ids);
  delete from public.family_members where id='83000000-0000-4000-8000-000000000301' and family_id=v_branch;
  delete from public.family_activity_logs where family_id=v_branch or entity_id=v_branch;
  delete from public.families where id=v_branch and slug='phase3-hosted-test-branch-20261124'
    and name='Synthetic Hosted Test Branch';

  if exists (select 1 from public.family_members where id=any(v_ids))
     or exists (select 1 from public.family_relationships where id=any(v_ids))
     or exists (select 1 from public.family_events where id=any(v_ids))
     or exists (select 1 from public.family_locations where id=any(v_ids))
     or exists (select 1 from public.family_media_references where id=any(v_ids))
     or exists (select 1 from public.family_event_people where event_id=any(v_ids))
     or exists (select 1 from public.family_media_people where media_id=any(v_ids))
     or exists (select 1 from public.family_activity_logs where entity_id=any(v_ids))
     or exists (select 1 from public.family_imports where family_id=v_family
       and source_filename='phase3-hosted-synthetic-import.ged'
       and file_sha256='dd9c4695106b3a33b2f90912b5bff14560b4a4fed003808b8846c876786fc1f5')
     or exists (select 1 from public.family_record_review_decisions where issue_key in (
       'synthetic-phase5b-review-permissions','synthetic-phase5b-member-review-write'))
     or exists (select 1 from public.families where id=v_branch or slug='phase3-hosted-test-branch-20261124')
     or exists (select 1 from storage.objects where bucket_id='family-archive-private'
       and name like v_family::text||'/phase3-hosted-check/%') then
    raise exception 'Synthetic fixture cleanup verification failed';
  end if;
end
$cleanup$;
