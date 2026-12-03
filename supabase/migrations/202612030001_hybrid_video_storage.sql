-- Hybrid video records retain edited previews in private Storage while
-- optionally linking to an externally hosted full-length recording.
-- Existing rows and object paths are preserved; no media is uploaded or moved.

alter table public.family_media_references
  alter column object_path drop not null,
  add column external_video_url text;

alter table public.family_media_references
  add constraint family_media_external_video_url_host_check
  check (
    external_video_url is null
    or (
      media_kind = 'video'
      and char_length(external_video_url) <= 2000
      and external_video_url ~ '^https://(drive\.google\.com|docs\.google\.com|dropbox\.com|www\.dropbox\.com)/[^[:space:]#]+'
    )
  ),
  add constraint family_media_storage_source_check
  check (
    (object_path is not null and split_part(object_path, '/', 1) = family_id::text)
    or (media_kind = 'video' and external_video_url is not null)
  );

comment on column public.family_media_references.external_video_url is
  'Optional HTTPS Google Drive/Dropbox full-recording link. Protected by the media row RLS policy; provider sharing ACLs remain independently required.';

