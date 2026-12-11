-- Browser uploads into the private archive are administrator-only. Family members continue to submit through the separately scoped contribution bucket.
drop policy if exists family_private_storage_insert on storage.objects;
create policy family_private_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'family-archive-private' and (select private.is_family_object_admin(name)));

drop policy if exists family_archive_authenticated_insert_guard on storage.objects;
create policy family_archive_authenticated_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'family-archive-private' or (select private.is_family_object_admin(name)));
