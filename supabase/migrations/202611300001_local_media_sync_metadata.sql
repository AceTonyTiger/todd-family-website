-- Local-only metadata needed for repeatable archive synchronization.
-- Existing media rows and associations are preserved; fields remain nullable
-- so historical imports need no guessed filename or source path.
alter table public.family_media_references
  add column if not exists original_filename text,
  add column if not exists archive_relative_path text,
  add column if not exists thumbnail_object_path text;

create unique index if not exists family_media_archive_path_unique
  on public.family_media_references(family_id, archive_relative_path)
  where archive_relative_path is not null;

alter table public.family_media_references
  add constraint family_media_thumbnail_same_family_path
  check (thumbnail_object_path is null or split_part(thumbnail_object_path, '/', 1) = family_id::text);
