-- Preserve the selected private album when website uploads are downloaded to Mac.
create or replace function public.get_family_media_sync_catalog(
  p_family_id uuid,
  p_actor_user_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_family_id constant uuid := '1180ac22-d2be-47ae-9e23-912b2202a84b';
  v_result jsonb;
begin
  if p_family_id <> v_family_id or not exists (
    select 1 from public.family_memberships m
    where m.family_id=v_family_id and m.user_id=p_actor_user_id
      and m.role='administrator' and m.status='active'
  ) then raise exception 'Active administrator membership required'; end if;

  select jsonb_build_object(
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'given_names',m.given_names,'surname',m.surname) order by m.surname,m.given_names)
      from public.family_members m where m.family_id=v_family_id),'[]'::jsonb),
    'archive_media',coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.id,'bucket_id',r.bucket_id,'object_path',r.object_path,'thumbnail_object_path',r.thumbnail_object_path,
      'media_kind',r.media_kind,'checksum_sha256',r.checksum_sha256,'title',r.title,'description',r.description,
      'historical_story',r.historical_story,'file_size_bytes',r.file_size_bytes,'captured_date',r.captured_date,
      'captured_date_text',r.captured_date_text,'captured_date_precision',r.captured_date_precision,
      'original_filename',r.original_filename,
      'album_id',r.album_id,
      'album_title',(select a.title from public.family_media_albums a where a.family_id=r.family_id and a.id=r.album_id),
      'location',(select jsonb_build_object('id',l.id,'label',l.label) from public.family_locations l where l.family_id=r.family_id and l.id=r.location_id),
      'people',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',concat_ws(' ',p.given_names,p.surname),'role',mp.role))
        from public.family_media_people mp join public.family_members p on p.family_id=mp.family_id and p.id=mp.family_member_id
        where mp.family_id=r.family_id and mp.media_id=r.id),'[]'::jsonb),
      'events',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'event_date',e.event_date,'event_date_text',e.event_date_text))
        from public.family_media_events me join public.family_events e on e.family_id=me.family_id and e.id=me.event_id
        where me.family_id=r.family_id and me.media_id=r.id),'[]'::jsonb),
      'tags',coalesce((select jsonb_agg(jsonb_build_object(
          'tag_text',t.tag_text,'tag_kind',t.tag_kind,'candidate_family_member_ids',t.candidate_family_member_ids,
          'matched_family_member_id',t.matched_family_member_id,'candidate_event_ids',t.candidate_event_ids,
          'matched_event_id',t.matched_event_id,'candidate_location_ids',t.candidate_location_ids,
          'matched_location_id',t.matched_location_id,'review_status',t.review_status))
        from public.family_media_tag_reviews t where t.family_id=r.family_id and t.media_id=r.id),'[]'::jsonb)
      ) order by r.created_at,r.id) from public.family_media_references r
      where r.family_id=v_family_id and r.bucket_id in ('family-archive-private','family-noticeboard-private') and r.media_kind in ('photo','video')),'[]'::jsonb),
    'story_photos',coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'story_id',s.id,'bucket_id','family-stories-private','object_path',p.object_path,
      'checksum_sha256',p.checksum_sha256,'original_filename',p.original_filename,'caption',p.caption,
      'sort_order',p.sort_order,'is_cover',p.is_cover,'story_title',s.title,'story_date',s.story_date,
      'story_date_text',s.story_date_text,'story_place',s.place_text,
      'people',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',concat_ws(' ',m.given_names,m.surname)))
        from public.family_story_people sp join public.family_members m on m.family_id=sp.family_id and m.id=sp.family_member_id
        where sp.family_id=p.family_id and sp.story_id=p.story_id),'[]'::jsonb)
      ) order by s.published_at,p.sort_order,p.id)
      from public.family_story_photos p join public.family_stories s on s.family_id=p.family_id and s.id=p.story_id
      where p.family_id=v_family_id and s.status='published' and p.archive_media_id is null and p.object_path is not null),'[]'::jsonb)
  ) into v_result;
  return v_result;
end; $$;
revoke all on function public.get_family_media_sync_catalog(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_family_media_sync_catalog(uuid,uuid) to service_role;
