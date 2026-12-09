-- Keep direct Storage reads inside the same active-family boundary as table reads.
drop policy family_story_people_read on public.family_story_people;
create policy family_story_people_read on public.family_story_people for select to authenticated using (
  private.is_family_administrator(family_id) or (
    private.is_active_family_member(family_id)
    and exists(select 1 from public.family_stories s
      where s.id=family_story_people.story_id
        and s.family_id=family_story_people.family_id
        and (s.status='published' or s.author_id=auth.uid()))
    and private.can_view_family_member(family_id,family_member_id)
  )
);

drop policy family_story_people_write on public.family_story_people;
create policy family_story_people_write on public.family_story_people for all to authenticated using (
  private.is_family_administrator(family_id) or exists(select 1 from public.family_stories s
    where s.id=family_story_people.story_id
      and s.family_id=family_story_people.family_id
      and private.can_manage_own_family_story(s.family_id,s.author_id))
) with check (
  private.is_family_administrator(family_id) or (
    exists(select 1 from public.family_stories s
      where s.id=family_story_people.story_id
        and s.family_id=family_story_people.family_id
        and private.can_manage_own_family_story(s.family_id,s.author_id))
    and private.can_view_family_member(family_id,family_member_id)
  )
);

drop policy family_story_photos_read on public.family_story_photos;
create policy family_story_photos_read on public.family_story_photos for select to authenticated using (
  (private.is_family_administrator(family_id) or (
    private.is_active_family_member(family_id)
    and exists(select 1 from public.family_stories s
      where s.id=family_story_photos.story_id
        and s.family_id=family_story_photos.family_id
        and (s.status='published' or s.author_id=auth.uid()))
  ))
  and (archive_media_id is null or private.can_view_family_media(family_id,archive_media_id))
);

drop policy family_story_photos_write on public.family_story_photos;
create policy family_story_photos_write on public.family_story_photos for all to authenticated using (
  private.is_family_administrator(family_id) or exists(select 1 from public.family_stories s
    where s.id=family_story_photos.story_id
      and s.family_id=family_story_photos.family_id
      and private.can_manage_own_family_story(s.family_id,s.author_id))
) with check (
  (private.is_family_administrator(family_id) or exists(select 1 from public.family_stories s
    where s.id=family_story_photos.story_id
      and s.family_id=family_story_photos.family_id
      and private.can_manage_own_family_story(s.family_id,s.author_id)))
  and (archive_media_id is null or private.can_view_family_media(family_id,archive_media_id))
);

drop policy family_story_objects_read on storage.objects;
create policy family_story_objects_read on storage.objects for select to authenticated using (
  bucket_id='family-stories-private' and exists(
    select 1 from public.family_stories s
    where s.family_id::text=(storage.foldername(name))[1]
      and s.id::text=(storage.foldername(name))[2]
      and (private.is_family_administrator(s.family_id)
        or (private.is_active_family_member(s.family_id)
          and (s.status='published' or s.author_id=auth.uid())))
  )
);
