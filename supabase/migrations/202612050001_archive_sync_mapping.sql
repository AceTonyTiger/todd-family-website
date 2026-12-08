-- A narrow, append-only crosswalk for the local archive synchronizer.
-- No family records, memberships, settings, or media are exposed through this table.
create table public.family_archive_sync_mappings (
  source_project text not null check (source_project = 'todd-family-website-local'),
  source_family_id uuid not null,
  hosted_family_id uuid not null check (hosted_family_id = '1180ac22-d2be-47ae-9e23-912b2202a84b'),
  gedcom_xref text not null check (gedcom_xref ~ '^@[^@[:space:]]{1,64}@$'),
  local_person_id uuid not null,
  hosted_person_id uuid not null,
  gedcom_sha256 text not null check (gedcom_sha256 ~ '^[0-9a-f]{64}$'),
  verified_at timestamptz not null default now(),
  primary key (source_project, source_family_id, gedcom_xref)
);

alter table public.family_archive_sync_mappings enable row level security;
revoke all on public.family_archive_sync_mappings from public, anon, authenticated, service_role;
grant select, insert on public.family_archive_sync_mappings to service_role;

-- The resolver can inspect only the source/import identity columns it needs.
grant select (id, family_id, source_filename, file_sha256, status, created_at, summary)
  on public.family_imports to service_role;
grant select (family_id, import_id, record_type, original_xref, mapped_entity_id)
  on public.family_import_records to service_role;

comment on table public.family_archive_sync_mappings is
  'Append-only local-to-hosted GEDCOM identity crosswalk; service-only access through archive-sync-mappings Edge Function.';
