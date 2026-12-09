-- Recheck authorship role on every write, including an account downgraded after publishing.
create or replace function private.can_manage_own_family_story(p_family_id uuid,p_author_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_author_id=(select auth.uid()) and exists(
    select 1 from public.family_memberships m
    where m.family_id=p_family_id and m.user_id=(select auth.uid()) and m.status='active'
      and m.role='family_member'
  );
$$;
revoke all on function private.can_manage_own_family_story(uuid,uuid) from public,anon;
grant execute on function private.can_manage_own_family_story(uuid,uuid) to authenticated;

drop policy family_stories_update on public.family_stories;
create policy family_stories_update on public.family_stories for update to authenticated using (
  private.is_family_administrator(family_id) or private.can_manage_own_family_story(family_id,author_id)
) with check (
  private.is_family_administrator(family_id) or private.can_manage_own_family_story(family_id,author_id)
);
drop policy family_stories_delete on public.family_stories;
create policy family_stories_delete on public.family_stories for delete to authenticated using (
  private.is_family_administrator(family_id) or private.can_manage_own_family_story(family_id,author_id)
);
drop policy family_story_photos_write on public.family_story_photos;
create policy family_story_photos_write on public.family_story_photos for all to authenticated using (
  private.is_family_administrator(family_id) or exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and private.can_manage_own_family_story(s.family_id,s.author_id))
) with check (
  (private.is_family_administrator(family_id) or exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and private.can_manage_own_family_story(s.family_id,s.author_id)))
  and (archive_media_id is null or private.can_view_family_media(family_id,archive_media_id))
);
drop policy family_story_people_write on public.family_story_people;
create policy family_story_people_write on public.family_story_people for all to authenticated using (
  private.is_family_administrator(family_id) or exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and private.can_manage_own_family_story(s.family_id,s.author_id))
) with check (
  private.is_family_administrator(family_id) or (exists(select 1 from public.family_stories s where s.id=story_id and s.family_id=family_id and private.can_manage_own_family_story(s.family_id,s.author_id)) and private.can_view_family_member(family_id,family_member_id))
);
drop policy family_story_objects_insert on storage.objects;
create policy family_story_objects_insert on storage.objects for insert to authenticated with check (
  bucket_id='family-stories-private' and (storage.foldername(name))[3]=auth.uid()::text and exists(
    select 1 from public.family_stories s where s.family_id::text=(storage.foldername(name))[1] and s.id::text=(storage.foldername(name))[2]
    and (private.can_manage_own_family_story(s.family_id,s.author_id) or private.is_family_administrator(s.family_id))
  )
);
drop policy family_story_objects_update on storage.objects;
create policy family_story_objects_update on storage.objects for update to authenticated using (
  bucket_id='family-stories-private' and (storage.foldername(name))[3]=auth.uid()::text and exists(
    select 1 from public.family_stories s where s.family_id::text=(storage.foldername(name))[1] and s.id::text=(storage.foldername(name))[2]
    and (private.can_manage_own_family_story(s.family_id,s.author_id) or private.is_family_administrator(s.family_id))
  )
) with check (
  bucket_id='family-stories-private' and (storage.foldername(name))[3]=auth.uid()::text and exists(
    select 1 from public.family_stories s where s.family_id::text=(storage.foldername(name))[1] and s.id::text=(storage.foldername(name))[2]
    and (private.can_manage_own_family_story(s.family_id,s.author_id) or private.is_family_administrator(s.family_id))
  )
);
drop policy family_story_objects_delete on storage.objects;
create policy family_story_objects_delete on storage.objects for delete to authenticated using (
  bucket_id='family-stories-private' and exists(select 1 from public.family_stories s where s.family_id::text=(storage.foldername(name))[1] and s.id::text=(storage.foldername(name))[2] and (private.can_manage_own_family_story(s.family_id,s.author_id) or private.is_family_administrator(s.family_id)))
);
